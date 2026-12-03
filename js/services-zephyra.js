'use strict';
// ============================================================
//  Simulated Zephyra services
// ============================================================
const ZPH = (() => {
  const L = t => Store.list(t);
  const G = (t, id) => Store.get(t, id);
  const nm = (t, id, dflt = '—') => U.esc(G(t, id)?.name ?? dflt);
  const badge = (txt, kind = '') => `<span class="badge ${kind}">${U.esc(txt)}</span>`;
  const FREE = ['z1.micro', 'z2.micro'];
  const RULE_PORTS = { 'SSH': 22, 'HTTP': 80, 'HTTPS': 443, 'RDP': 3389, 'MySQL/Aurora': 3306, 'All traffic': 'all', 'Custom TCP': null };
  const rulePort = r => (RULE_PORTS[r.type] == null ? String(r.port || '') : RULE_PORTS[r.type]);

  function sgAllows(sg, port, ip) {
    if (!sg) return false;
    return (sg.inbound || []).some(r => {
      const p = rulePort(r);
      let portOk;
      if (p === 'all') portOk = true;
      else if (String(p).includes('-')) { const [a, b] = String(p).split('-').map(Number); portOk = port >= a && port <= b; }
      else portOk = Number(p) === port;
      const src = String(r.source || '');
      return portOk && (src === '0.0.0.0/0' || U.ipInCidr(ip, src));
    });
  }
  const subnetVpc = id => (!id || id === 'default' ? 'default' : G('subnet', id)?.vpc);
  const rtFor = id => L('rtb').find(t => (t.assoc || []).includes(id));
  function isPublicSubnet(id) {
    if (!id || id === 'default') return true;
    const sub = G('subnet', id);
    const rt = rtFor(id);
    return !!(sub && rt && (rt.routes || []).some(r => r.dest === '0.0.0.0/0' && String(r.target).startsWith('igw-') && G('igw', r.target)?.vpc === sub.vpc));
  }
  function natRouted(id) {
    const rt = rtFor(id);
    return !!(rt && (rt.routes || []).some(r => r.dest === '0.0.0.0/0' && String(r.target).startsWith('nat-') && G('nat', r.target)));
  }
  const vpcOpts = (withDefault = false) => (withDefault ? [{ value: 'default', label: 'Default VPC (172.31.0.0/16)' }] : [])
    .concat(L('vpc').map(v => ({ value: v.id, label: `${v.name} (${v.cidr})` })));
  const subnetOpts = () => [{ value: 'default', label: 'Default subnet (default VPC, public)' }]
    .concat(L('subnet').map(s => ({ value: s.id, label: `${s.name} — ${s.cidr} (${G('vpc', s.vpc)?.name || '?'}, ${isPublicSubnet(s.id) ? 'public' : 'private'})` })));

  // ---------- IAM evaluation ----------
  const MANAGED = {
    AdministratorAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] },
    ReadOnlyAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: ['*:Get*', '*:List*', '*:Describe*'], Resource: '*' }] },
    StorageReadOnlyAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: ['storage:Get*', 'storage:List*'], Resource: '*' }] },
    StorageFullAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: 'storage:*', Resource: '*' }] },
    ComputeReadOnlyAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: 'compute:Describe*', Resource: '*' }] },
    ComputeFullAccess: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: 'compute:*', Resource: '*' }] },
    ChangeOwnPassword: { Version: '2025-01-01', Statement: [{ Effect: 'Allow', Action: ['iam:ChangePassword', 'iam:GetAccountPasswordPolicy'], Resource: '*' }] },
  };
  const policyOpts = () => Object.keys(MANAGED).map(k => ({ value: 'mp:' + k, label: k + ' (provider managed)' }))
    .concat(L('idpolicy').map(p => ({ value: p.id, label: p.name + ' (customer managed)' })));
  const policyName = ref => (String(ref).startsWith('mp:') ? ref.slice(3) : G('idpolicy', ref)?.name || '(deleted policy)');
  function policyDoc(ref) {
    if (String(ref).startsWith('mp:')) return MANAGED[ref.slice(3)];
    try { return JSON.parse(G('idpolicy', ref)?.doc || 'null'); } catch { return null; }
  }
  function validatePolicy(txt) {
    let d;
    try { d = JSON.parse(txt); } catch (e) { return 'Invalid JSON: ' + e.message; }
    if (d.Version !== '2025-01-01') return 'Policy "Version" must be "2025-01-01"';
    const st = [].concat(d.Statement || []);
    if (!st.length) return '"Statement" is required';
    for (const [i, s] of st.entries()) {
      if (!['Allow', 'Deny'].includes(s.Effect)) return `Statement[${i}].Effect must be "Allow" or "Deny"`;
      if (!s.Action) return `Statement[${i}].Action is required`;
      for (const a of [].concat(s.Action)) if (a !== '*' && !/^[a-z0-9*-]+:[A-Za-z0-9*]+$/.test(a)) return `Statement[${i}]: invalid action "${a}" — use the form service:Action, e.g. storage:GetObject`;
      if (!s.Resource) return `Statement[${i}].Resource is required`;
    }
    return null;
  }
  function principalPolicies(kind, p) {
    if (kind === 'role') return p.policies || [];
    const fromGroups = (p.groups || []).flatMap(g => G('idgroup', g)?.policies || []);
    return [...(p.policies || []), ...fromGroups];
  }
  function evalIam(refs, action, resource) {
    let allow = null;
    for (const ref of refs) {
      const doc = policyDoc(ref);
      if (!doc) continue;
      for (const st of [].concat(doc.Statement || [])) {
        const acts = [].concat(st.Action || []);
        const ress = [].concat(st.Resource || '*');
        if (acts.some(a => U.wild(a, action)) && ress.some(r => U.wild(r, resource))) {
          if (st.Effect === 'Deny') return { decision: 'explicitDeny', by: policyName(ref) };
          allow ||= policyName(ref);
        }
      }
    }
    return allow ? { decision: 'allowed', by: allow } : { decision: 'implicitDeny' };
  }

  // ---------- Object Storage helpers ----------
  const latest = (b, key) => (b.objects || []).filter(o => o.key === key && o.latest)[0];
  const liveKeys = b => [...new Set((b.objects || []).filter(o => o.latest && !o.marker).map(o => o.key))];
  function putObject(b, key, size, cls) {
    const ver = b.versioning === 'Enabled';
    if (b.versioning === 'Disabled') b.objects = b.objects.filter(o => o.key !== key);
    if (b.versioning === 'Suspended') b.objects = b.objects.filter(o => !(o.key === key && o.versionId === 'null'));
    b.objects.forEach(o => { if (o.key === key) o.latest = false; });
    b.objects.push({ key, size, cls, versionId: ver ? U.uid('', 16) + U.uid('', 16) : 'null', latest: true, marker: false, modified: U.now() });
  }

  const vmUser = ami => (ami.includes('Ubuntu') ? 'ubuntu' : ami.includes('Debian') ? 'admin' : 'zp-user');
  const distro = ami => (ami.includes('Ubuntu') ? 'ubuntu' : ami.includes('Debian') ? 'debian' : 'rhel');

  return { L, G, nm, badge, FREE, sgAllows, isPublicSubnet, natRouted, subnetVpc, vpcOpts, subnetOpts, rulePort, RULE_PORTS,
    MANAGED, policyOpts, policyName, policyDoc, validatePolicy, principalPolicies, evalIam, latest, liveKeys, putObject, vmUser, distro };
})();

(() => {
  const { L, G, nm, badge, FREE } = ZPH;

  // ======================= Compute =======================
  const sgRuleFields = [
    { name: 'type', label: 'Type', type: 'select', options: Object.keys(ZPH.RULE_PORTS), default: 'SSH' },
    { name: 'port', label: 'Port range', show: r => ZPH.RULE_PORTS[r.type] == null, placeholder: '8080 or 8000-8100', na: '(auto)',
      validate: v => (/^\d+(-\d+)?$/.test(String(v)) ? null : 'Enter a port like 8080 or a range like 8000-8100'), required: true },
    { name: 'source', label: 'Source', type: 'select', default: '0.0.0.0/0',
      options: (_v, S) => [{ value: '0.0.0.0/0', label: 'Anywhere-IPv4 (0.0.0.0/0)' }, { value: S.myIp + '/32', label: `My IP (${S.myIp}/32)` }, { value: '10.0.0.0/16', label: 'Custom 10.0.0.0/16 (inside VPC)' }] },
  ];
  const describeRules = r => (r.inbound || []).map(x => `${x.type} ${ZPH.rulePort(x) === 'all' ? 'all' : ZPH.rulePort(x)} ← ${x.source}`).join('<br>') || '<span class="muted">none</span>';

  Sim.register('zephyra', {
    id: 'compute', name: 'Compute', icon: '🖥️', desc: 'Virtual servers (instances), key pairs and security groups.',
    types: [
      {
        type: 'vminst', label: 'Instances', singular: 'instance', prefix: 'i-', idLen: 17, createLabel: 'Launch instance', submitLabel: 'Launch instance', wide: true,
        note: 'Free tier: 750 hours/month of <b>z1.micro</b> or <b>z2.micro</b>. Stop or terminate instances you are not using.',
        fields: [
          { name: 'name', label: 'Name', required: true, default: 'web-server-1' },
          { name: 'ami', label: 'Machine image', type: 'select', options: ['Zephyra Linux 2025', 'Ubuntu Server 24.04 LTS', 'Windows Server 2022 Base', 'Debian 12'] },
          { name: 'itype', label: 'Instance type', type: 'select', options: [
            { value: 'z1.micro', label: 'z1.micro — 1 vCPU, 1 GiB (Free tier eligible)' }, { value: 'z2.micro', label: 'z2.micro — 2 vCPU, 1 GiB (Free tier eligible)' },
            { value: 'z2.medium', label: 'z2.medium — 2 vCPU, 4 GiB ($0.0416/hr)' }, { value: 'g5.large', label: 'g5.large — 2 vCPU, 8 GiB ($0.096/hr)' }] },
          { name: 'key', label: 'Key pair (login)', type: 'select', options: () => [{ value: '', label: 'Proceed without a key pair (Not recommended)' }].concat(L('keypair').map(k => ({ value: k.id, label: k.name }))),
            help: 'Create a key pair first under the "Key pairs" tab.' },
          { name: 'subnet', label: 'Network: subnet', type: 'select', options: ZPH.subnetOpts },
          { name: 'publicIp', label: 'Auto-assign public IP', type: 'checkbox', text: 'Enable', default: true },
          { name: 'sg', label: 'Firewall: security group', type: 'select', required: true, options: () => L('secgroup').map(s => ({ value: s.id, label: `${s.name} (${s.vpc === 'default' ? 'default VPC' : G('vpc', s.vpc)?.name})` })),
            help: 'Create a security group first under the "Security groups" tab.' },
          { name: 'storage', label: 'Storage (GiB, gp3)', type: 'number', default: 8, min: 1, validate: v => (v >= 1 && v <= 30 ? null : 'Free tier includes up to 30 GiB of EBS storage') },
          { name: 'userData', label: 'User data (optional startup script)', type: 'textarea', rows: 3, placeholder: '#!/bin/bash\ndnf install -y nginx\nsystemctl start nginx' },
        ],
        validate: v => {
          const sg = G('secgroup', v.sg);
          if (sg && sg.vpc !== ZPH.subnetVpc(v.subnet)) return `Security group "${sg.name}" belongs to a different VPC than the selected subnet. Pick a security group from the same VPC.`;
          return null;
        },
        onCreate: (r, S) => {
          r.state = 'running';
          r.az = r.subnet === 'default' ? S.region + 'a' : G('subnet', r.subnet)?.az;
          r.privateIp = r.subnet === 'default' ? U.hostIp('172.31.0.0/20', U.rnd(4000)) : U.hostIp(G('subnet', r.subnet)?.cidr, L('vminst').length + 6);
          r.publicIp = r.publicIp ? U.publicIp() : '';
          r.web = {};
          r.role = '';
          const ud = r.userData || '';
          const m = ud.match(/(dnf|yum|apt(?:-get)?) install[^\n]*\b(nginx|httpd|apache2)\b/);
          if (m && /systemctl (start|enable --now)|apt/.test(ud)) { r.web = { installed: { [m[2]]: true }, server: m[2], running: true }; }
        },
        afterCreate: r => { if (!r.key) UI.toast('Launched without a key pair — you will not be able to SSH in.', 'warn', 5000); },
        columns: [
          ['name', 'Name'], ['id', 'Instance ID', r => `<code>${r.id}</code>`],
          ['state', 'State', r => badge(r.state, { running: 'ok', stopped: 'warn', terminated: 'err' }[r.state])],
          ['itype', 'Type', r => U.esc(r.itype) + (FREE.includes(r.itype) ? ' ' + badge('free tier', 'ok') : '')],
          ['publicIp', 'Public IPv4', r => U.esc(r.publicIp || '—')], ['az', 'AZ'],
          ['sg', 'Security group', r => nm('secgroup', r.sg)],
        ],
        dim: r => r.state === 'terminated',
        hide: ['web', 'userData'],
        actions: [
          {
            label: 'Connect (SSH / RDP)', kind: 'primary', when: r => r.state === 'running',
            run: (r, S) => {
              const sg = G('secgroup', r.sg);
              const win = r.ami.startsWith('Windows');
              const port = win ? 3389 : 22;
              if (!r.publicIp) return { error: 'This instance has no public IPv4 address, so you cannot reach it from the internet.\nRelaunch it with "Auto-assign public IP" enabled.' };
              if (!ZPH.isPublicSubnet(r.subnet)) return { error: 'Connection timed out.\nThe instance is in a subnet whose route table has no route 0.0.0.0/0 → Internet Gateway (it is a private subnet).' };
              if (!ZPH.sgAllows(sg, port, S.myIp)) return { error: `Connection timed out.\nSecurity group "${sg?.name}" has no inbound rule allowing ${win ? 'RDP (3389)' : 'SSH (22)'} from your IP ${S.myIp}.\nFix: Compute → Security groups → ${sg?.name} → Edit inbound rules.` };
              if (!r.key) return { error: 'Permission denied (publickey).\nThe instance was launched without a key pair, so there is no way to authenticate. Terminate it and launch a new one with a key pair.' };
              r.sshOk = true;
              Store.changed();
              const key = G('keypair', r.key)?.name || 'key';
              if (win) { Sim.rdpDesktop({ title: `Remote Desktop — Administrator@${r.publicIp} (password decrypted with ${key}.pem)`, web: r.web, onChange: () => Store.changed() }); return; }
              Sim.openShell({ title: `ssh -i "${key}.pem" ${ZPH.vmUser(r.ami)}@${r.publicIp}`, user: ZPH.vmUser(r.ami), host: 'ip-' + r.privateIp.replace(/\./g, '-'), distro: ZPH.distro(r.ami), web: r.web, privateIp: r.privateIp, onChange: () => Store.changed() });
            },
          },
          {
            label: 'Open public IP in browser', when: r => r.state === 'running',
            run: (r, S) => {
              const sg = G('secgroup', r.sg);
              if (!r.publicIp) return { error: 'No public IPv4 address on this instance.' };
              if (!ZPH.isPublicSubnet(r.subnet)) return { error: `This site can't be reached.\nThe instance's subnet has no route to an Internet Gateway.` };
              if (!ZPH.sgAllows(sg, 80, S.myIp)) return { error: `This site can't be reached — http://${r.publicIp} took too long to respond.\nERR_CONNECTION_TIMED_OUT\n\nHint: security group "${sg?.name}" needs an inbound HTTP (80) rule.` };
              if (!r.web?.running) return { error: `This site can't be reached — ${r.publicIp} refused to connect.\nERR_CONNECTION_REFUSED\n\nHint: no web server is listening on port 80. Connect via SSH and install/start nginx or httpd.` };
              r.httpOk = true;
              Store.changed();
              UI.browser('http://' + r.publicIp, Sim.wrapPage(r.web.page, r.web.server));
            },
          },
          { label: 'Stop', when: r => r.state === 'running', run: r => { r.state = 'stopped'; if (r.web) r.web.running = r.web.enabled ? r.web.running : false; return 'Instance stopped. (You are not charged for compute while stopped; EBS storage is still billed.)'; } },
          { label: 'Start', when: r => r.state === 'stopped', run: r => { r.state = 'running'; if (r.publicIp) r.publicIp = U.publicIp(); return 'Instance started. Note: the public IP changed! Use a static public IP if you need a fixed address.'; } },
          { label: 'Modify IAM role', when: r => r.state !== 'terminated',
            fields: [{ name: 'role', label: 'IAM role', type: 'select', placeholder: 'No IAM role', options: () => L('idrole').filter(x => x.trusted === 'Service: Compute instances').map(x => ({ value: x.id, label: x.name })), help: 'Only roles whose trusted entity is "Service: Compute instances" can be attached.' }],
            values: r => ({ role: r.role || '' }), run: (r, S, v) => { r.role = v.role; return v.role ? 'IAM role attached to the instance' : 'IAM role removed'; } },
          { label: 'Edit security group', when: r => r.state !== 'terminated',
            fields: r => [{ name: 'sg', label: 'Security group', type: 'select', options: () => L('secgroup').filter(s => s.vpc === ZPH.subnetVpc(r.subnet)).map(s => ({ value: s.id, label: s.name })) }],
            values: r => ({ sg: r.sg }), run: (r, S, v) => { r.sg = v.sg; return 'Security group changed'; } },
          { label: 'Terminate', kind: 'danger', when: r => r.state !== 'terminated', run: r => { r.state = 'terminated'; r.publicIp = ''; return 'Instance terminated'; } },
        ],
        details: r => [
          ['Name', U.esc(r.name)], ['State', badge(r.state)], ['Machine image', U.esc(r.ami)], ['Instance type', U.esc(r.itype)],
          ['Public IPv4', U.esc(r.publicIp || '—')], ['Private IPv4', U.esc(r.privateIp)], ['Subnet', r.subnet === 'default' ? 'Default subnet' : nm('subnet', r.subnet)],
          ['Security group', `${nm('secgroup', r.sg)}<br><small>${describeRules(G('secgroup', r.sg) || {})}</small>`],
          ['Key pair', r.key ? nm('keypair', r.key) : '<span class="err-t">none</span>'], ['IAM role', r.role ? nm('idrole', r.role) : '—'],
          ['Web server', r.web?.server ? `${U.esc(r.web.server)} — ${r.web.running ? 'running' : 'stopped'}` : '—'], ['Launched', U.fmtTime(r.created)],
        ],
      },
      {
        type: 'keypair', label: 'Key pairs', singular: 'key pair', prefix: 'key-', idLen: 17,
        fields: [
          { name: 'name', label: 'Name', required: true, default: 'my-lab-key', validate: v => (/^[\w.-]{1,255}$/.test(v) ? null : 'Use letters, numbers, ., - and _ only') },
          { name: 'keyType', label: 'Key pair type', type: 'select', options: ['RSA', 'ED25519'] },
          { name: 'format', label: 'Private key file format', type: 'select', options: [{ value: '.pem', label: '.pem (for OpenSSH: Linux, macOS, Windows 10+)' }, { value: '.ppk', label: '.ppk (for PuTTY)' }] },
          { type: 'info', kind: 'warn', html: 'The private key file downloads automatically. <b>Store it safely</b> — on real Zephyra you can never download it again.' },
        ],
        onCreate: r => { r.fingerprint = Array.from({ length: 16 }, () => U.uid('', 2)).join(':'); },
        afterCreate: r => U.download(r.name + r.format, `-----BEGIN ${r.keyType === 'RSA' ? 'RSA' : 'OPENSSH'} PRIVATE KEY-----\nSIMULATED-KEY-FOR-CLOUD-LAB-PRACTICE-ONLY\n${btoa(r.id + r.fingerprint)}\n-----END ${r.keyType === 'RSA' ? 'RSA' : 'OPENSSH'} PRIVATE KEY-----\n`),
        columns: [['name', 'Name'], ['keyType', 'Type'], ['fingerprint', 'Fingerprint', r => `<code class="small">${r.fingerprint}</code>`], ['created', 'Created', r => U.fmtDate(r.created)]],
        canDelete: r => (L('vminst').some(i => i.key === r.id && i.state !== 'terminated') ? 'Instances that use this key pair are still running. (On real Zephyra you could delete it, but you would lose access to those instances.)' : null),
      },
      {
        type: 'secgroup', label: 'Security groups', singular: 'security group', prefix: 'sg-', idLen: 17, wide: true,
        fields: [
          { name: 'name', label: 'Security group name', required: true, default: 'web-sg' },
          { name: 'description', label: 'Description', required: true, default: 'Allow SSH and HTTP' },
          { name: 'vpc', label: 'VPC', type: 'select', options: () => ZPH.vpcOpts(true) },
          { name: 'inbound', label: 'Inbound rules', type: 'list', fields: sgRuleFields, addLabel: 'Add rule', emptyText: 'No inbound rules — all incoming traffic is blocked.',
            default: [{ type: 'SSH', port: '', source: '0.0.0.0/0' }] },
          { type: 'info', html: 'Outbound: all traffic allowed (default). Security groups are <b>stateful</b> — return traffic is automatically allowed.' },
        ],
        columns: [['name', 'Name'], ['vpc', 'VPC', r => (r.vpc === 'default' ? 'default' : nm('vpc', r.vpc))], ['inbound', 'Inbound rules', r => describeRules(r)], ['description', 'Description']],
        actions: [{ label: 'Edit inbound rules', kind: 'primary', wide: true, fields: [{ name: 'inbound', label: 'Inbound rules', type: 'list', fields: sgRuleFields, addLabel: 'Add rule' }],
          values: r => ({ inbound: r.inbound }), run: (r, S, v) => { r.inbound = v.inbound; return 'Inbound rules saved'; } }],
        canDelete: r => (L('vminst').some(i => i.sg === r.id && i.state !== 'terminated') ? 'This security group is attached to an instance. Terminate the instance or change its security group first.' : null),
      },
    ],
  });

  // ======================= Object Storage =======================
  const CLASSES = ['STANDARD', 'AUTO_TIERING', 'INFREQUENT_ACCESS', 'ONEZONE_INFREQUENT', 'ARCHIVE_INSTANT', 'ARCHIVE', 'DEEP_ARCHIVE'];
  Sim.register('zephyra', {
    id: 'objstore', name: 'Object Storage', icon: '🪣', desc: 'Object storage in buckets. Bucket names are globally unique across all Zephyra accounts.',
    types: [{
      type: 'bucket', label: 'Buckets', singular: 'bucket', prefix: 'bkt-', createLabel: 'Create bucket',
      fields: [
        { name: 'name', label: 'Bucket name', required: true, placeholder: 'e.g. cclab-yourname-2026', help: 'Globally unique, 3–63 characters: lowercase letters, numbers, hyphens and dots.',
          validate: v => {
            if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v)) return 'Bucket names must be 3–63 characters, lowercase letters, numbers, dots and hyphens, starting and ending with a letter or number';
            if (/\.\./.test(v) || /^\d+\.\d+\.\d+\.\d+$/.test(v)) return 'Bucket names cannot contain ".." or look like an IP address';
            if (['test', 'mybucket', 'my-bucket', 'bucket', 'demo', 'test-bucket', 'mytestbucket'].includes(v)) return 'BucketAlreadyExists: this name is already taken by another Zephyra account. Add your initials or register number to make it unique.';
            return null;
          } },
        { name: 'region', label: 'Zephyra Region', type: 'select', options: ZP_REGIONS.map(([v, l]) => ({ value: v, label: `${l} ${v}` })), default: S => S.region },
        { name: 'blockPublic', label: 'Block Public Access', type: 'checkbox', text: 'Block all public access (recommended)', default: true },
        { name: 'versioning', label: 'Bucket Versioning', type: 'select', options: ['Disabled', 'Enabled'] },
        { name: 'encryption', label: 'Default encryption', type: 'select', options: ['Provider-managed keys', 'Customer-managed keys (KMS)'] },
      ],
      onCreate: r => { r.objects = []; r.lifecycle = []; r.website = null; },
      columns: [['name', 'Name'], ['region', 'Region'], ['versioning', 'Versioning', r => badge(r.versioning, r.versioning === 'Enabled' ? 'ok' : '')],
        ['objects', 'Objects', r => ZPH.liveKeys(r).length + (r.objects.length ? ` <span class="muted small">(${r.objects.length} versions)</span>` : '')],
        ['lifecycle', 'Lifecycle rules', r => r.lifecycle.length], ['blockPublic', 'Access', r => (r.blockPublic ? 'Bucket and objects not public' : badge('Public', 'warn'))]],
      details: r => [
        ['Region', U.esc(r.region)], ['Versioning', U.esc(r.versioning)], ['Block public access', r.blockPublic ? 'On' : 'Off'], ['Encryption', U.esc(r.encryption)],
        ['Objects (all versions)', r.objects.length ? UI.table(['Key', 'Version ID', 'Latest', 'Class', 'Size'], [...r.objects].reverse().map(o => [U.esc(o.key), `<code class="small">${o.versionId.slice(0, 12)}${o.versionId.length > 12 ? '…' : ''}</code>`, o.latest ? '✔' : '', o.marker ? badge('Delete marker', 'warn') : o.cls, o.marker ? '—' : o.size + ' KB'])).outerHTML : '<span class="muted">empty</span>'],
        ['Lifecycle rules', r.lifecycle.length ? r.lifecycle.map(l => `<b>${U.esc(l.name)}</b>: prefix "${U.esc(l.prefix || '*')}"${l.tDays ? `, → ${l.tClass} after ${l.tDays} days` : ''}${l.eDays ? `, expire after ${l.eDays} days` : ''}${l.ncDays ? `, delete noncurrent versions after ${l.ncDays} days` : ''}`).join('<br>') : '—'],
        ['Static website', r.website ? `Enabled — <code>http://${U.esc(r.name)}.site.${r.region}.zephyra.example</code>` : 'Disabled'],
      ],
      actions: [
        { label: 'Upload object', kind: 'primary', fields: [
          { name: 'key', label: 'Object key (file name)', required: true, default: 'notes.txt', validate: v => (/^[\w!\-.*'()/ ]{1,1024}$/.test(v) ? null : 'Invalid object key') },
          { name: 'size', label: 'Size (KB)', type: 'number', default: 12, min: 1 },
          { name: 'cls', label: 'Storage class', type: 'select', options: CLASSES },
        ], submit: 'Upload', run: (b, S, v) => { const had = ZPH.liveKeys(b).includes(v.key); ZPH.putObject(b, v.key, v.size || 1, v.cls); return had ? (b.versioning === 'Enabled' ? `Uploaded a NEW VERSION of ${v.key}` : `Overwrote ${v.key} (versioning is off — the old copy is gone)`) : `Uploaded ${v.key}`; } },
        { label: 'Delete object', when: b => ZPH.liveKeys(b).length, fields: [{ name: 'key', label: 'Object', type: 'select', options: (_v, S) => [] }], // replaced below
          run: () => null },
        { label: 'Restore deleted object', when: b => b.objects.some(o => o.latest && o.marker),
          fields: b => [{ name: 'key', label: 'Object with a delete marker', type: 'select', options: () => [...new Set(b.objects.filter(o => o.latest && o.marker).map(o => o.key))] },
            { type: 'info', html: 'Restoring = permanently deleting the <b>delete marker</b>. The previous version becomes the current version again.' }],
          submit: 'Delete marker (restore)',
          run: (b, S, v) => {
            const mk = ZPH.latest(b, v.key);
            b.objects = b.objects.filter(o => o !== mk);
            const prev = b.objects.filter(o => o.key === v.key);
            if (prev.length) prev[prev.length - 1].latest = true;
            Store.flag('objRestored');
            return `${v.key} restored`;
          } },
        { label: 'Edit versioning', fields: b => [{ name: 'versioning', label: 'Bucket Versioning', type: 'select', options: b.versioning === 'Disabled' ? ['Disabled', 'Enabled'] : ['Enabled', 'Suspended'],
          help: 'Once enabled, versioning can only be <b>suspended</b>, never disabled again.' }], values: b => ({ versioning: b.versioning }),
          run: (b, S, v) => { b.versioning = v.versioning; return 'Versioning: ' + v.versioning; } },
        { label: 'Create lifecycle rule', wide: true, fields: [
          { name: 'name', label: 'Rule name', required: true, default: 'archive-old-objects' },
          { name: 'prefix', label: 'Filter: prefix (blank = whole bucket)', placeholder: 'logs/' },
          { name: 'tDays', label: 'Transition current versions after (days)', type: 'number', default: 30, min: 0 },
          { name: 'tClass', label: 'Transition to storage class', type: 'select', options: CLASSES.slice(1) },
          { name: 'eDays', label: 'Expire (delete) current versions after (days)', type: 'number', default: 365, min: 0 },
          { name: 'ncDays', label: 'Permanently delete noncurrent versions after (days)', type: 'number', placeholder: 'optional', min: 0 },
        ], run: (b, S, v) => {
          if (!v.tDays && !v.eDays && !v.ncDays) return { formError: 'Configure at least one action (transition or expiration).' };
          if (v.tDays && ['INFREQUENT_ACCESS', 'ONEZONE_INFREQUENT'].includes(v.tClass) && v.tDays < 30) return { formError: `Objects must be stored at least 30 days before they can transition to ${v.tClass}.` };
          if (v.tDays && v.eDays && v.eDays <= v.tDays) return { formError: 'Expiration days must be greater than the transition days.' };
          if (b.lifecycle.some(l => l.name === v.name)) return { formError: 'A rule with this name already exists.' };
          b.lifecycle.push({ ...v, status: 'Enabled' });
          return 'Lifecycle rule created';
        } },
        { label: 'Static website hosting', fields: [
          { name: 'enabled', label: 'Static website hosting', type: 'checkbox', text: 'Enable', default: true },
          { name: 'index', label: 'Index document', default: 'index.html', show: v => v.enabled },
          { name: 'blockPublic', label: 'Block Public Access', type: 'checkbox', text: 'Block all public access', show: v => v.enabled, help: 'A public website needs Block Public Access turned OFF and a bucket policy allowing storage:GetObject.' },
        ], values: b => ({ enabled: !!b.website || true, index: b.website?.index || 'index.html', blockPublic: b.blockPublic }),
          run: (b, S, v) => { b.website = v.enabled ? { index: v.index } : null; if (v.enabled) b.blockPublic = v.blockPublic; return v.enabled ? 'Static website hosting enabled' : 'Static website hosting disabled'; } },
        { label: 'Visit website endpoint', when: b => !!b.website, run: b => {
          const url = `http://${b.name}.site.${b.region}.zephyra.example`;
          if (b.blockPublic) return { error: `403 Forbidden\nCode: AccessDenied\n\nBlock Public Access is ON for this bucket, so nobody can read the website.` };
          const o = ZPH.latest(b, b.website.index);
          if (!o || o.marker) return { error: `404 Not Found\nCode: NoSuchKey\nKey: ${b.website.index}\n\nUpload an object named ${b.website.index} first.` };
          Store.flag('objWebsite');
          UI.browser(url, `<html><body style="font-family:sans-serif;margin:3em"><h1>Hello from Object Storage!</h1><p>This page is <code>${U.esc(b.website.index)}</code> served from bucket <b>${U.esc(b.name)}</b> as a static website.</p></body></html>`);
        } },
        { label: 'Empty bucket', when: b => b.objects.length, kind: 'danger', run: b => { b.objects = []; return 'Bucket emptied (all objects and versions deleted)'; } },
      ],
      canDelete: b => (b.objects.length ? 'BucketNotEmpty: the bucket still contains objects or object versions. Use "Empty bucket" first.' : null),
    }],
  });
  // "Delete object" needs access to the bucket for its options:
  const s3t = Sim.services.zephyra.find(s => s.id === 'objstore').types[0];
  const delAct = s3t.actions.find(a => a.label === 'Delete object');
  delAct.fields = b => [{ name: 'key', label: 'Object', type: 'select', options: () => ZPH.liveKeys(b) },
    { type: 'info', html: b.versioning === 'Disabled' ? 'Versioning is <b>off</b>: the object will be permanently deleted.' : 'Versioning is on: Object Storage adds a <b>delete marker</b>; older versions are kept and the object can be restored.' }];
  delAct.submit = 'Delete';
  delAct.run = (b, S, v) => {
    if (b.versioning === 'Disabled') { b.objects = b.objects.filter(o => o.key !== v.key); return `${v.key} permanently deleted`; }
    b.objects.forEach(o => { if (o.key === v.key) o.latest = false; });
    b.objects.push({ key: v.key, versionId: U.uid('', 32), latest: true, marker: true, modified: U.now() });
    Store.flag('objDeleteMarker');
    return `Delete marker added for ${v.key}`;
  };

  // ======================= VPC =======================
  const routeFields = [
    { name: 'dest', label: 'Destination', default: '0.0.0.0/0', validate: v => U.cidrErr(v, 0, 32) },
    { name: 'target', label: 'Target', type: 'select', options: v => L('igw').filter(g => g.vpc && g.vpc === v.vpc).map(g => ({ value: g.id, label: `Internet Gateway — ${g.name}` }))
      .concat(L('nat').filter(n => G('subnet', n.subnet)?.vpc === v.vpc).map(n => ({ value: n.id, label: `NAT Gateway — ${n.name}` }))), empty: '— no IGW/NAT in this VPC —', required: true },
  ];
  Sim.register('zephyra', {
    id: 'vpc', name: 'VPC', icon: '🌐', desc: 'Virtual Private Cloud — your own isolated network: subnets, route tables, internet & NAT gateways.',
    types: [
      {
        type: 'vpc', label: 'Your VPCs', singular: 'VPC', prefix: 'vpc-', idLen: 17, createLabel: 'Create VPC',
        fields: [
          { name: 'name', label: 'Name tag', required: true, default: 'lab-vpc' },
          { name: 'cidr', label: 'IPv4 CIDR block', required: true, default: '10.0.0.0/16', validate: v => U.cidrErr(v, 16, 28), help: 'Block size must be between /16 and /28. Use private ranges: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16.' },
          { name: 'tenancy', label: 'Tenancy', type: 'select', options: ['Default', 'Dedicated ($2/hr per region — avoid!)'] },
        ],
        validate: v => (!['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some(p => U.cidrContains(p, v.cidr)) ? 'Use an RFC 1918 private range (10.x, 172.16–31.x or 192.168.x).' : null),
        onCreate: r => { r.mainRt = true; },
        columns: [['name', 'Name'], ['id', 'VPC ID', r => `<code>${r.id}</code>`], ['cidr', 'IPv4 CIDR'],
          ['igw', 'Internet gateway', r => { const g = L('igw').find(x => x.vpc === r.id); return g ? U.esc(g.name) : '—'; }],
          ['subnets', 'Subnets', r => L('subnet').filter(s => s.vpc === r.id).length]],
        hide: ['mainRt'],
        canDelete: r => (L('subnet').some(s => s.vpc === r.id) ? 'Delete the subnets in this VPC first.' : L('igw').some(g => g.vpc === r.id) ? 'Detach the internet gateway first.' : L('secgroup').some(s => s.vpc === r.id) ? 'Delete the security groups in this VPC first.' : null),
        onDelete: r => { Store.S.res.rtb = L('rtb').filter(t => t.vpc !== r.id); },
      },
      {
        type: 'subnet', label: 'Subnets', singular: 'subnet', prefix: 'subnet-', idLen: 17,
        fields: [
          { name: 'name', label: 'Subnet name', required: true, default: 'public-subnet-1' },
          { name: 'vpc', label: 'VPC', type: 'select', required: true, options: () => ZPH.vpcOpts(false), empty: '— create a VPC first —' },
          { name: 'az', label: 'Availability Zone', type: 'select', options: (v, S) => ['a', 'b', 'c'].map(x => S.region + x) },
          { name: 'cidr', label: 'IPv4 subnet CIDR block', required: true, default: '10.0.1.0/24', validate: (v, vals) => {
            const e = U.cidrErr(v, 16, 28); if (e) return e;
            const vpc = G('vpc', vals.vpc);
            if (vpc && !U.cidrContains(vpc.cidr, v)) return `Must be inside the VPC range ${vpc.cidr}`;
            const clash = L('subnet').find(s => s.vpc === vals.vpc && U.cidrOverlap(s.cidr, v));
            return clash ? `Overlaps with subnet ${clash.name} (${clash.cidr})` : null;
          } },
          { name: 'autoPublicIp', label: 'Auto-assign public IPv4', type: 'checkbox', text: 'Enable', default: false },
        ],
        columns: [['name', 'Name'], ['cidr', 'IPv4 CIDR'], ['vpc', 'VPC', r => nm('vpc', r.vpc)], ['az', 'AZ'],
          ['type', 'Type', r => (ZPH.isPublicSubnet(r.id) ? badge('public', 'ok') : ZPH.natRouted(r.id) ? badge('private (NAT)', 'info') : badge('private', ''))],
          ['ips', 'Available IPs', r => { const p = U.parseCidr(r.cidr); return p ? p.size - 5 : '?'; }],
          ['rt', 'Route table', r => { const t = L('rtb').find(x => (x.assoc || []).includes(r.id)); return t ? U.esc(t.name) : '<span class="muted">main</span>'; }]],
        note: 'A subnet is <b>public</b> when its route table sends 0.0.0.0/0 to an Internet Gateway. Zephyra reserves 5 IP addresses in every subnet.',
        canDelete: r => (L('vminst').some(i => i.subnet === r.id && i.state !== 'terminated') ? 'Instances are running in this subnet.' : L('nat').some(n => n.subnet === r.id) ? 'A NAT gateway is in this subnet — delete it first.' : null),
        onDelete: r => L('rtb').forEach(t => { t.assoc = (t.assoc || []).filter(x => x !== r.id); }),
      },
      {
        type: 'igw', label: 'Internet gateways', singular: 'internet gateway', prefix: 'igw-', idLen: 17,
        fields: [{ name: 'name', label: 'Name tag', required: true, default: 'lab-igw' }],
        onCreate: r => { r.vpc = ''; },
        afterCreate: () => UI.toast('Next: open the gateway and choose "Attach to VPC"', 'info', 5000),
        columns: [['name', 'Name'], ['id', 'ID', r => `<code>${r.id}</code>`], ['state', 'State', r => (r.vpc ? badge('Attached', 'ok') : badge('Detached', 'warn'))], ['vpc', 'VPC', r => (r.vpc ? nm('vpc', r.vpc) : '—')]],
        actions: [
          { label: 'Attach to VPC', kind: 'primary', when: r => !r.vpc, fields: [{ name: 'vpc', label: 'VPC', type: 'select', required: true, options: () => L('vpc').filter(v => !L('igw').some(g => g.vpc === v.id)).map(v => ({ value: v.id, label: v.name })), empty: '— no VPC without a gateway —' }],
            run: (r, S, v) => { r.vpc = v.vpc; return 'Internet gateway attached'; } },
          { label: 'Detach from VPC', when: r => r.vpc, run: r => {
            if (L('rtb').some(t => (t.routes || []).some(x => x.target === r.id))) return { error: 'Route tables still have routes pointing to this gateway. Remove those routes first.' };
            r.vpc = ''; return 'Detached';
          } },
        ],
        canDelete: r => (r.vpc ? 'Detach the internet gateway from its VPC first.' : null),
      },
      {
        type: 'nat', label: 'NAT gateways', singular: 'NAT gateway', prefix: 'nat-', idLen: 17,
        note: '⚠ NAT gateways are <b>not free</b> (~$0.045/hour + data). On a real account, delete it right after the lab.',
        fields: [
          { name: 'name', label: 'Name', required: true, default: 'lab-nat' },
          { name: 'subnet', label: 'Subnet', type: 'select', required: true, options: () => L('subnet').map(s => ({ value: s.id, label: `${s.name} (${s.cidr}) — ${ZPH.isPublicSubnet(s.id) ? 'public' : 'private'}` })), empty: '— create a subnet first —', help: 'A public NAT gateway must be placed in a <b>public</b> subnet.' },
          { name: 'connectivity', label: 'Connectivity type', type: 'select', options: ['Public', 'Private'] },
          { name: 'eip', label: 'Static public IP', type: 'checkbox', text: 'Allocate a new static public IP', default: true, show: v => v.connectivity === 'Public' },
        ],
        validate: v => {
          if (v.connectivity === 'Public' && !ZPH.isPublicSubnet(v.subnet)) return 'This subnet is private (no route to an Internet Gateway). A public NAT gateway must live in a public subnet so it can reach the internet.';
          if (v.connectivity === 'Public' && !v.eip) return 'A public NAT gateway needs a static public IP.';
          return null;
        },
        onCreate: r => { r.publicIp = r.connectivity === 'Public' ? U.publicIp(54) : ''; r.state = 'Available'; },
        columns: [['name', 'Name'], ['state', 'State', r => badge(r.state, 'ok')], ['connectivity', 'Type'], ['publicIp', 'Static IP'], ['subnet', 'Subnet', r => nm('subnet', r.subnet)]],
        canDelete: () => null,
        onDelete: r => L('rtb').forEach(t => { t.routes = (t.routes || []).filter(x => x.target !== r.id); }),
      },
      {
        type: 'rtb', label: 'Route tables', singular: 'route table', prefix: 'rtb-', idLen: 17, wide: true,
        fields: [
          { name: 'name', label: 'Name', required: true, default: 'public-rt' },
          { name: 'vpc', label: 'VPC', type: 'select', required: true, options: () => ZPH.vpcOpts(false), empty: '— create a VPC first —' },
          { type: 'info', html: v => `Every route table has a local route: <code>${U.esc(G('vpc', v.vpc)?.cidr || 'VPC CIDR')} → local</code>` },
          { name: 'routes', label: 'Routes', type: 'list', fields: routeFields, addLabel: 'Add route', emptyText: 'No extra routes.' },
          { name: 'assoc', label: 'Subnet associations', type: 'multiselect', options: v => L('subnet').filter(s => s.vpc === v.vpc).map(s => ({ value: s.id, label: `${s.name} (${s.cidr})` })), empty: '— no subnets in this VPC —' },
        ],
        validate: v => {
          const other = L('rtb').find(t => (t.assoc || []).some(a => v.assoc.includes(a)));
          if (other) return `A subnet can be associated with only one route table — one of the selected subnets is already associated with "${other.name}".`;
          const dup = v.routes.map(r => r.dest).find((d, i, a) => a.indexOf(d) !== i);
          return dup ? `Duplicate route destination ${dup}` : null;
        },
        columns: [['name', 'Name'], ['vpc', 'VPC', r => nm('vpc', r.vpc)],
          ['routes', 'Routes', r => [`${U.esc(G('vpc', r.vpc)?.cidr)} → local`].concat((r.routes || []).map(x => `${U.esc(x.dest)} → ${U.esc(G(x.target.startsWith('igw-') ? 'igw' : 'nat', x.target)?.name || x.target)}`)).join('<br>')],
          ['assoc', 'Associated subnets', r => (r.assoc || []).map(id => nm('subnet', id)).join(', ') || '—']],
        actions: [
          { label: 'Edit routes', kind: 'primary', wide: true, fields: [{ name: 'routes', label: 'Routes', type: 'list', fields: routeFields, addLabel: 'Add route' }],
            values: r => ({ routes: r.routes, vpc: r.vpc }), run: (r, S, v) => { r.routes = v.routes; return 'Routes saved'; } },
          { label: 'Edit subnet associations', fields: [{ name: 'assoc', label: 'Subnets', type: 'multiselect', options: v => L('subnet').filter(s => s.vpc === v.vpc).map(s => ({ value: s.id, label: `${s.name} (${s.cidr})` })) }],
            values: r => ({ assoc: r.assoc, vpc: r.vpc, _id: r.id }),
            run: (r, S, v) => {
              const other = L('rtb').find(t => t.id !== r.id && (t.assoc || []).some(a => v.assoc.includes(a)));
              if (other) return { formError: `A selected subnet is already associated with "${other.name}". Remove it there first.` };
              r.assoc = v.assoc; return 'Associations saved';
            } },
        ],
      },
    ],
  });

  // ======================= App Platform =======================
  const PLATFORMS = ['Node.js 20', 'Python 3.12', 'Java 21', 'PHP 8.3', 'Docker', '.NET 8 on Linux'];
  const envVarFields = [
    { name: 'key', label: 'Name', required: true, validate: v => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? null : 'Use letters, digits and _ (e.g. APP_ENV)') },
    { name: 'value', label: 'Value' },
  ];
  const ebPage = (e, S) => `<!DOCTYPE html><html><body style="font-family:sans-serif;margin:0">
    <div style="background:#232f3e;color:#fff;padding:24px 32px"><h1 style="margin:0">Congratulations!</h1><p style="margin:6px 0 0">Your ${U.esc(e.platform.split(' ')[0])} application <b>${U.esc(G('paasapp', e.app)?.name || '')}</b> is running on Zephyra App Platform.</p></div>
    <div style="padding:24px 32px"><p><b>Environment:</b> ${U.esc(e.name)} &nbsp; <b>Version:</b> ${U.esc(e.versions[e.versions.length - 1].label)} &nbsp; <b>Instances:</b> ${e.minInst}${e.maxInst > e.minInst ? '–' + e.maxInst + ' (auto scaling)' : ''}</p>
    <h3>Environment properties read by the app (process.env)</h3>
    ${(e.envVars || []).length ? `<table border="1" cellpadding="6" style="border-collapse:collapse">${e.envVars.map(x => `<tr><td><code>${U.esc(x.key)}</code></td><td>${U.esc(x.value)}</td></tr>`).join('')}</table>` : '<p><i>None configured. Add some under Configuration → Environment properties.</i></p>'}
    </div></body></html>`;
  Sim.register('zephyra', {
    id: 'platform', name: 'App Platform', icon: '🌱', desc: 'Platform-as-a-Service: upload your code — App Platform provisions Compute, load balancing, auto scaling and monitoring.',
    types: [
      {
        type: 'paasapp', label: 'Applications', singular: 'application', prefix: 'app-', createLabel: 'Create application',
        fields: [{ name: 'name', label: 'Application name', required: true, default: 'student-webapp' }, { name: 'description', label: 'Description' }],
        columns: [['name', 'Application'], ['envs', 'Environments', r => L('paasenv').filter(e => e.app === r.id && e.status !== 'Terminated').map(e => U.esc(e.name)).join(', ') || '—'], ['created', 'Created', r => U.fmtDate(r.created)]],
        canDelete: r => (L('paasenv').some(e => e.app === r.id && e.status !== 'Terminated') ? 'Terminate the environments of this application first.' : null),
      },
      {
        type: 'paasenv', label: 'Environments', singular: 'environment', prefix: 'e-', createLabel: 'Create environment', submitLabel: 'Create environment', wide: true,
        fields: [
          { name: 'app', label: 'Application', type: 'select', required: true, options: () => L('paasapp').map(a => ({ value: a.id, label: a.name })), empty: '— create an application first —' },
          { name: 'tier', label: 'Environment tier', type: 'select', options: ['Web server environment', 'Worker environment'] },
          { name: 'name', label: 'Environment name', required: true, default: 'Studentwebapp-env', validate: v => (/^[a-zA-Z0-9][a-zA-Z0-9-]{2,38}[a-zA-Z0-9]$/.test(v) ? null : '4–40 characters: letters, numbers and hyphens') },
          { name: 'platform', label: 'Platform', type: 'select', options: PLATFORMS },
          { name: 'code', label: 'Application code', type: 'select', options: ['Sample application', 'Upload your code'] },
          { name: 'zip', label: 'Source bundle (.zip)', show: v => v.code === 'Upload your code', required: true, placeholder: 'myapp-v1.zip', validate: v => (/\.zip$/i.test(v) ? null : 'Upload a .zip file') },
          { name: 'preset', label: 'Configuration preset', type: 'select', options: ['Single instance (free tier eligible)', 'High availability (load balancer + auto scaling)'] },
          { name: 'itype', label: 'Instance type', type: 'select', options: ['z2.micro', 'z2.small', 'z1.micro'] },
          { name: 'envVars', label: 'Environment properties', type: 'list', fields: envVarFields, addLabel: 'Add property', emptyText: 'No environment properties (you can add them later under Configure).' },
        ],
        validate: v => (L('paasenv').some(e => e.name.toLowerCase() === v.name.toLowerCase() && e.status !== 'Terminated') ? 'Environment name already in use' : null),
        unique: false,
        onCreate: (r, S) => {
          r.status = 'Ready'; r.health = 'Ok';
          r.url = `${r.name.toLowerCase()}.${S.region}.platform.zephyra.example`;
          r.versions = [{ label: r.code === 'Sample application' ? 'Sample Application' : r.zip.replace(/\.zip$/i, ''), at: U.now() }];
          const ha = r.preset.startsWith('High');
          r.minInst = 1; r.maxInst = ha ? 4 : 1;
        },
        afterCreate: r => UI.toast(`Environment ${r.name} launched: Compute instance, security group${r.maxInst > 1 ? ', load balancer, auto scaling group' : ''} and monitoring alarms were created for you.`, 'info', 6000),
        columns: [['name', 'Environment'], ['app', 'Application', r => nm('paasapp', r.app)], ['health', 'Health', r => (r.status === 'Terminated' ? badge('Terminated', 'err') : badge(r.health, 'ok'))],
          ['platform', 'Platform'], ['version', 'Running version', r => U.esc(r.versions[r.versions.length - 1].label)], ['url', 'Domain', r => (r.status === 'Terminated' ? '—' : `<code class="small">${r.url}</code>`)]],
        dim: r => r.status === 'Terminated',
        details: r => [['Environment', U.esc(r.name)], ['Status', U.esc(r.status)], ['Health', U.esc(r.health)], ['URL', `<code>http://${r.url}</code>`], ['Platform', U.esc(r.platform)],
          ['Capacity', `${r.itype}, ${r.minInst}–${r.maxInst} instance(s)`], ['Environment properties', (r.envVars || []).map(x => `<code>${U.esc(x.key)}=${U.esc(x.value)}</code>`).join('<br>') || '—'],
          ['Application versions', r.versions.map(x => `${U.esc(x.label)} <span class="muted small">${U.fmtTime(x.at)}</span>`).reverse().join('<br>')]],
        actions: [
          { label: 'Open environment URL', kind: 'primary', when: r => r.status !== 'Terminated', run: (r, S) => { r.opened = true; Store.changed(); UI.browser('http://' + r.url, ebPage(r, S)); } },
          { label: 'Configure (env properties & capacity)', when: r => r.status !== 'Terminated', wide: true,
            fields: r => [
              { name: 'envVars', label: 'Environment properties', type: 'list', fields: envVarFields, addLabel: 'Add property' },
              { name: 'itype', label: 'Instance type', type: 'select', options: ['z2.micro', 'z2.small', 'z1.micro', 'z2.medium'] },
              { name: 'minInst', label: 'Auto scaling — min instances', type: 'number', min: 1, show: () => r.preset.startsWith('High') },
              { name: 'maxInst', label: 'Auto scaling — max instances', type: 'number', min: 1, show: () => r.preset.startsWith('High') },
            ],
            values: r => ({ envVars: r.envVars, itype: r.itype, minInst: r.minInst, maxInst: r.maxInst }),
            run: (r, S, v) => {
              if (v.minInst != null && (v.minInst < 1 || v.maxInst < v.minInst || v.maxInst > 10)) return { formError: 'Need 1 ≤ min ≤ max ≤ 10' };
              const keys = v.envVars.map(x => x.key); if (new Set(keys).size !== keys.length) return { formError: 'Duplicate environment property names' };
              Object.assign(r, v); r.health = 'Ok'; return 'Configuration updated — environment is applying the change (rolling update)';
            } },
          { label: 'Upload and deploy', when: r => r.status !== 'Terminated',
            fields: [{ name: 'zip', label: 'Source bundle (.zip)', required: true, default: 'myapp-v2.zip', validate: v => (/\.zip$/i.test(v) ? null : 'Must be a .zip file') },
              { name: 'label', label: 'Version label', required: true, default: 'v2' }],
            run: (r, S, v) => { if (r.versions.some(x => x.label === v.label)) return { formError: 'That version label already exists' }; r.versions.push({ label: v.label, at: U.now() }); return `Deployed version ${v.label}`; } },
          { label: 'Restart app server(s)', when: r => r.status !== 'Terminated', run: () => 'App servers restarted' },
          { label: 'Terminate environment', kind: 'danger', when: r => r.status !== 'Terminated', run: r => { r.status = 'Terminated'; r.health = 'Grey'; return 'Environment terminated — all its Compute instances and load balancers were deleted.'; } },
        ],
      },
    ],
  });

  // ======================= IAM =======================
  const POLICY_TEMPLATE = JSON.stringify({ Version: '2025-01-01', Statement: [{ Sid: 'ReadOnlyLabBucket', Effect: 'Allow', Action: ['storage:GetObject', 'storage:ListBucket'], Resource: ['zrn:storage:::my-lab-bucket', 'zrn:storage:::my-lab-bucket/*'] }] }, null, 2);
  const SIM_ACTIONS = ['storage:ListBucket', 'storage:GetObject', 'storage:PutObject', 'storage:DeleteObject', 'storage:DeleteBucket', 'compute:DescribeInstances', 'compute:RunInstances', 'compute:TerminateInstances', 'iam:CreateUser', 'iam:ChangePassword'];
  Sim.register('zephyra', {
    id: 'identity', name: 'IAM', icon: '🔐', desc: 'Identity and Access Management — users, groups, roles and policies. Follow least privilege: grant only what is needed.',
    tools: [{
      label: '🧪 Policy simulator',
      intro: 'Test whether a user or role is allowed to perform an action. IAM evaluation: an explicit <b>Deny</b> always wins; otherwise an <b>Allow</b> is needed; with no matching statement the result is an <b>implicit deny</b>.',
      fields: [
        { name: 'principal', label: 'User or role', type: 'select', required: true, options: () => L('iduser').map(u => ({ value: 'u:' + u.id, label: 'User: ' + u.name })).concat(L('idrole').map(r => ({ value: 'r:' + r.id, label: 'Role: ' + r.name }))), empty: '— create a user or role first —' },
        { name: 'action', label: 'Action', type: 'select', options: SIM_ACTIONS },
        { name: 'resource', label: 'Resource name (ZRN)', default: '*', help: 'e.g. <code>zrn:storage:::my-lab-bucket/*</code> or <code>*</code>' },
      ],
      run: (S, v) => {
        const [k, id] = v.principal.split(':');
        const p = k === 'u' ? G('iduser', id) : G('idrole', id);
        const refs = ZPH.principalPolicies(k === 'u' ? 'user' : 'role', p);
        const res = ZPH.evalIam(refs, v.action, v.resource || '*');
        Store.flag(res.decision === 'allowed' ? 'simAllow' : 'simDeny');
        const txt = { allowed: ['allowed', 'ok', `Allowed by policy <b>${U.esc(res.by)}</b>.`], explicitDeny: ['denied', 'err', `Explicitly denied by policy <b>${U.esc(res.by)}</b>.`], implicitDeny: ['denied', 'err', 'Implicitly denied — no attached policy allows this action on this resource.'] }[res.decision];
        return { title: 'Simulation result', html: `<p><b>${U.esc(p.name)}</b> → <code>${U.esc(v.action)}</code> on <code>${U.esc(v.resource || '*')}</code></p><p>${badge(txt[0], txt[1])} ${txt[2]}</p><p class="muted small">Policies evaluated: ${refs.map(r => U.esc(ZPH.policyName(r))).join(', ') || 'none'}</p>` };
      },
    }],
    types: [
      {
        type: 'iduser', label: 'Users', singular: 'user', prefix: 'ZPU', idLen: 16, wide: true,
        fields: [
          { name: 'name', label: 'User name', required: true, default: 'dev-student1', validate: v => (/^[\w+=,.@-]{1,64}$/.test(v) ? null : 'Up to 64 characters: letters, digits and + = , . @ - _') },
          { name: 'console', label: 'Console access', type: 'checkbox', text: 'Provide user access to the Zephyra Management Console', default: true },
          { name: 'password', label: 'Console password', type: 'password', required: true, show: v => v.console, validate: v => U.strongPwd(v), help: 'Password policy: 8+ characters with upper, lower, number and symbol.' },
          { name: 'reset', label: '', type: 'checkbox', text: 'User must create a new password at next sign-in (recommended)', default: true, show: v => v.console },
          { name: 'groups', label: 'Add user to groups', type: 'multiselect', options: () => L('idgroup').map(g => ({ value: g.id, label: g.name })), empty: '— no groups yet —' },
          { name: 'policies', label: 'Attach policies directly', type: 'multiselect', options: ZPH.policyOpts, help: 'Best practice: attach policies to <b>groups</b>, not directly to users.' },
        ],
        onCreate: r => { r.mfa = false; r.keys = []; },
        afterCreate: (r, S) => {
          if (r.console) U.download(`${r.name}_credentials.csv`, `User name,Password,Console sign-in URL\n${r.name},${r.password},https://console.zephyra.example/${S.account}\n`);
        },
        columns: [['name', 'User name'], ['groups', 'Groups', r => (r.groups || []).map(g => nm('idgroup', g)).join(', ') || '—'], ['console', 'Console access', r => (r.console ? 'Enabled' : '—')],
          ['mfa', 'MFA', r => (r.mfa ? badge('Virtual MFA', 'ok') : badge('Not enabled', 'warn'))], ['keys', 'Access keys', r => (r.keys || []).length]],
        details: r => [['User name', U.esc(r.name)], ['ZRN', `<code>zrn:iam::${Store.S.account}:user/${U.esc(r.name)}</code>`], ['Console access', r.console ? 'Enabled' : 'Disabled'], ['MFA', r.mfa ? 'Assigned (virtual)' : 'Not assigned'],
          ['Groups', (r.groups || []).map(g => nm('idgroup', g)).join(', ') || '—'], ['Directly attached policies', (r.policies || []).map(p => U.esc(ZPH.policyName(p))).join(', ') || '—'],
          ['Effective policies', [...new Set(ZPH.principalPolicies('user', r))].map(p => U.esc(ZPH.policyName(p))).join(', ') || '—'], ['Access keys', (r.keys || []).map(k => `<code>${k}</code>`).join('<br>') || '—']],
        actions: [
          { label: 'Assign MFA device', kind: 'primary', when: r => !r.mfa, intro: 'Scan the QR code with an authenticator app, then enter two <b>consecutive</b> codes. <br><span class="muted">Simulator: type any two different 6-digit numbers.</span>',
            fields: [{ name: 'device', label: 'Device name', required: true, default: 'my-phone' }, { name: 'c1', label: 'MFA code 1', required: true, validate: v => (/^\d{6}$/.test(v) ? null : '6 digits') }, { name: 'c2', label: 'MFA code 2', required: true, validate: v => (/^\d{6}$/.test(v) ? null : '6 digits') }],
            run: (r, S, v) => (v.c1 === v.c2 ? { formError: 'The two codes must be consecutive (different) codes.' } : ((r.mfa = true), 'MFA device assigned')) },
          { label: 'Add to groups / attach policies', fields: [{ name: 'groups', label: 'Groups', type: 'multiselect', options: () => L('idgroup').map(g => ({ value: g.id, label: g.name })) }, { name: 'policies', label: 'Directly attached policies', type: 'multiselect', options: ZPH.policyOpts }],
            values: r => ({ groups: r.groups, policies: r.policies }), run: (r, S, v) => { r.groups = v.groups; r.policies = v.policies; return 'Permissions updated'; } },
          { label: 'Create access key', when: r => (r.keys || []).length < 2, fields: [{ name: 'use', label: 'Use case', type: 'select', options: ['Command Line Interface (CLI)', 'Local code', 'Application running outside Zephyra'] }, { type: 'info', kind: 'warn', html: 'Access keys are long-term credentials. Never commit them to GitHub! Prefer IAM roles for apps on Zephyra.' }],
            run: r => {
              const id = 'ZPAK' + Array.from({ length: 16 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[U.rnd(32)]).join('');
              r.keys = [...(r.keys || []), id];
              U.download(`${r.name}_accessKeys.csv`, `Access key ID,Secret access key\n${id},SIMULATED/${U.uid('', 32)}\n`);
              return 'Access key created and downloaded (the secret is shown only once)';
            } },
          { label: 'Deactivate MFA', when: r => r.mfa, run: r => { r.mfa = false; return 'MFA removed'; } },
        ],
      },
      {
        type: 'idgroup', label: 'User groups', singular: 'user group', prefix: 'AGPA', idLen: 16,
        fields: [{ name: 'name', label: 'User group name', required: true, default: 'Developers' }, { name: 'policies', label: 'Attach permissions policies', type: 'multiselect', options: ZPH.policyOpts }],
        columns: [['name', 'Group name'], ['users', 'Users', r => L('iduser').filter(u => (u.groups || []).includes(r.id)).length], ['policies', 'Permissions', r => (r.policies || []).map(p => U.esc(ZPH.policyName(p))).join(', ') || '—']],
        actions: [{ label: 'Edit permissions', fields: [{ name: 'policies', label: 'Policies', type: 'multiselect', options: ZPH.policyOpts }], values: r => ({ policies: r.policies }), run: (r, S, v) => { r.policies = v.policies; return 'Permissions updated'; } }],
        onDelete: r => L('iduser').forEach(u => { u.groups = (u.groups || []).filter(g => g !== r.id); }),
      },
      {
        type: 'idrole', label: 'Roles', singular: 'role', prefix: 'AROA', idLen: 16,
        intro: 'A role is assumed by a trusted entity (e.g. an Compute instance) and gives it temporary credentials — no access keys stored on the server.',
        fields: [
          { name: 'trusted', label: 'Trusted entity type', type: 'select', options: ['Service: Compute instances', 'Service: Functions', 'Another account'] },
          { name: 'policies', label: 'Permissions policies', type: 'multiselect', options: ZPH.policyOpts },
          { name: 'name', label: 'Role name', required: true, default: 'VM-Storage-ReadOnly-Role' },
          { name: 'description', label: 'Description', default: 'Allows Compute instances to read Object Storage' },
        ],
        columns: [['name', 'Role name'], ['trusted', 'Trusted entity'], ['policies', 'Policies', r => (r.policies || []).map(p => U.esc(ZPH.policyName(p))).join(', ') || '—'],
          ['used', 'Used by', r => L('vminst').filter(i => i.role === r.id && i.state !== 'terminated').map(i => U.esc(i.name)).join(', ') || '—']],
        onDelete: r => L('vminst').forEach(i => { if (i.role === r.id) i.role = ''; }),
      },
      {
        type: 'idpolicy', label: 'Policies', singular: 'policy', prefix: 'ANPA', idLen: 16, wide: true,
        note: 'Provider-managed policies available: ' + Object.keys(ZPH.MANAGED).map(k => `<code>${k}</code>`).join(' '),
        fields: [
          { name: 'name', label: 'Policy name', required: true, default: 'Storage-LabBucket-ReadOnly' },
          { name: 'description', label: 'Description' },
          { name: 'doc', label: 'Policy editor (JSON)', type: 'textarea', rows: 14, required: true, default: POLICY_TEMPLATE, validate: v => ZPH.validatePolicy(v) },
        ],
        columns: [['name', 'Policy name'], ['type', 'Type', () => 'Customer managed'], ['stmts', 'Statements', r => { try { return [].concat(JSON.parse(r.doc).Statement).length; } catch { return '?'; } }],
          ['attached', 'Attached to', r => L('iduser').filter(u => (u.policies || []).includes(r.id)).length + L('idgroup').filter(g => (g.policies || []).includes(r.id)).length + L('idrole').filter(x => (x.policies || []).includes(r.id)).length]],
        details: r => [['Name', U.esc(r.name)], ['ZRN', `<code>zrn:iam::${Store.S.account}:policy/${U.esc(r.name)}</code>`], ['Description', U.esc(r.description || '—')], ['Document', `<pre class="json">${U.esc(r.doc)}</pre>`]],
        actions: [{ label: 'Edit policy', wide: true, fields: [{ name: 'doc', label: 'Policy JSON', type: 'textarea', rows: 14, required: true, validate: v => ZPH.validatePolicy(v) }], values: r => ({ doc: r.doc }), run: (r, S, v) => { r.doc = v.doc; return 'Policy saved (new default version)'; } }],
        canDelete: r => (L('iduser').some(u => (u.policies || []).includes(r.id)) || L('idgroup').some(g => (g.policies || []).includes(r.id)) || L('idrole').some(x => (x.policies || []).includes(r.id)) ? 'Detach this policy from all users, groups and roles first.' : null),
      },
    ],
  });

  // ======================= Billing =======================
  Sim.register('zephyra', {
    id: 'billing', name: 'Billing & Cost Mgmt', icon: '💰', desc: 'Budgets and Free Tier usage. On a real account, the FIRST thing to do is create a budget alert.',
    page: S => {
      const hrs = L('vminst').filter(i => i.state === 'running').reduce((a, i) => a + Math.max(1, (Date.now() - new Date(i.created)) / 3.6e6), 0);
      const nat = L('nat').length;
      const box = U.el('div', { class: 'cards3' },
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Month-to-date cost (simulated)'), U.el('div', { class: 'kpi-v' }, '$' + (nat * 0.045 * 24 + L('vminst').filter(i => i.state === 'running' && !FREE.includes(i.itype)).length * 0.05 * 24).toFixed(2))),
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Compute free tier hours used'), U.el('div', { class: 'kpi-v' }, `${hrs.toFixed(1)} / 750`)),
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Paid resources running'), U.el('div', { class: 'kpi-v' + (nat ? ' err-t' : '') }, nat ? `${nat} NAT gateway(s)` : 'None')));
      return box;
    },
    types: [{
      type: 'budget', label: 'Budgets', singular: 'budget', prefix: 'bdg-', createLabel: 'Create budget',
      fields: [
        { name: 'kind', label: 'Budget template', type: 'select', options: ['Zero spend budget', 'Monthly cost budget'] },
        { name: 'name', label: 'Budget name', required: true, default: 'My Zero-Spend Budget' },
        { name: 'amount', label: 'Budgeted amount ($ per month)', type: 'number', default: 5, min: 1, show: v => v.kind === 'Monthly cost budget', required: true },
        { name: 'threshold', label: 'Alert threshold (% of budget)', type: 'number', default: 80, min: 1, max: 200, show: v => v.kind === 'Monthly cost budget', required: true },
        { name: 'email', label: 'Email recipients', required: true, default: (S) => Auth.user?.email || '', validate: v => (v.split(',').every(e => U.emailOk(e.trim())) ? null : 'Enter valid email address(es), comma-separated') },
      ],
      onCreate: r => { if (r.kind === 'Zero spend budget') { r.amount = 0.01; r.threshold = 100; } },
      columns: [['name', 'Name'], ['kind', 'Type'], ['amount', 'Amount', r => '$' + r.amount], ['threshold', 'Alert at', r => r.threshold + '%'], ['email', 'Notify']],
    }],
  });

  // ======================= Cloud Shell =======================
  function zepCli(c) {
    const S = Store.S;
    if (!c) return '';
    if (c === 'help') return 'Simulated Zephyra Cloud Shell. Try:\n  zep account whoami\n  zep storage ls\n  zep storage mb sb://<bucket-name>\n  zep compute list-instances\n  zep network list-vpcs\n  zep iam list-users\n  zep config get region';
    if (!c.startsWith('zep ')) return `bash: ${c.split(' ')[0]}: command not found (type 'help')`;
    S.flags.zepCli = true;
    const j = o => JSON.stringify(o, null, 4);
    if (c === 'zep account whoami') return j({ UserId: 'ZPU' + U.uid('', 12).toUpperCase(), Account: S.account, Zrn: `zrn:iam::${S.account}:user/${(Auth.user?.email || 'student').split('@')[0]}` });
    if (c === 'zep config get region') return S.region;
    if (c === 'zep storage ls') return L('bucket').map(b => `${b.created.slice(0, 10)} ${b.created.slice(11, 19)} ${b.name}`).join('\n');
    let m = c.match(/^zep storage mb sb:\/\/([^\s/]+)$/);
    if (m) {
      const name = m[1];
      if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name)) return `make_bucket failed: sb://${name} An error occurred (InvalidBucketName)`;
      if (L('bucket').some(b => b.name === name)) return `make_bucket failed: sb://${name} An error occurred (BucketAlreadyOwnedByYou)`;
      L('bucket').push({ id: U.uid('bkt-'), name, region: S.region, blockPublic: true, versioning: 'Disabled', encryption: 'Provider-managed keys', objects: [], lifecycle: [], website: null, created: U.now() });
      Store.changed();
      return `make_bucket: ${name}`;
    }
    if (c === 'zep compute list-instances') return j({ Reservations: L('vminst').map(i => ({ Instances: [{ InstanceId: i.id, InstanceType: i.itype, State: { Name: i.state }, PublicIpAddress: i.publicIp || undefined, PrivateIpAddress: i.privateIp, Tags: [{ Key: 'Name', Value: i.name }] }] })) });
    if (c === 'zep network list-vpcs') return j({ Vpcs: [{ VpcId: 'vpc-default', CidrBlock: '172.31.0.0/16', IsDefault: true }].concat(L('vpc').map(v => ({ VpcId: v.id, CidrBlock: v.cidr, IsDefault: false, Tags: [{ Key: 'Name', Value: v.name }] }))) });
    if (c === 'zep iam list-users') return j({ Users: L('iduser').map(u => ({ UserName: u.name, UserId: u.id, Zrn: `zrn:iam::${S.account}:user/${u.name}`, CreateDate: u.created })) });
    return `zep: error: this simulator does not support "${c.slice(4)}". Type 'help' for supported commands.`;
  }
  Sim.register('zephyra', {
    id: 'shell', name: 'Cloud Shell', icon: '⌨️', desc: 'A browser-based shell with the Zephyra CLI pre-installed and already authenticated as you.',
    page: () => U.el('div', {}, U.el('p', {}, 'Everything you do in the console can also be done with the zep CLI.'),
      U.el('button', { class: 'btn primary', type: 'button', onclick: () => UI.terminal({ title: `Cloud Shell — ${Store.S.region}`, banner: 'Preparing your terminal... done.\nType \'help\' for supported Zephyra CLI commands.', prompt: '[cloudshell-user@ip-10-0-0-1 ~]$', onCommand: c => { const r = zepCli(c); Store.changed(); return r; } }) }, 'Open Cloud Shell')),
  });
})();
