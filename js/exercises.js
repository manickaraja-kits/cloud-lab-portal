'use strict';
// ============================================================
//  The 12 lab exercises — instructions + auto-checked tasks
// ============================================================
const L = t => Store.list(t);
const code = s => `<code>${s}</code>`;

const EXERCISES = [
  {
    id: 1, provider: 'zephyra', start: 'billing', title: 'Host a web page on the cloud & navigate the console',
    objective: 'Publish your own web page on a real cloud hosting service (GitHub Pages), then learn to navigate a cloud management console and set up cost control.',
    concepts: 'GitHub Pages is a <b>static web hosting</b> service: your files are stored in GitHub and served worldwide over HTTPS through a CDN — the same model as Zephyra Object Storage static website hosting or Cirrona static Web Apps. You never manage a server (that is what makes it a cloud <b>service</b>).',
    steps: [
      'Click <b>Download my starter page</b> below. It already contains your name and email — open it in a text editor and personalise it (about me, register number, skills).',
      'Sign in at <a href="https://github.com" target="_blank" rel="noopener">github.com</a> (create a free account if needed) → <b>New repository</b> → name it ' + code('cloud-lab-site') + ' → <b>Public</b> → Create.',
      'On the repo page click <b>uploading an existing file</b> → drag in ' + code('index.html') + ' → <b>Commit changes</b>.',
      '<b>Settings → Pages</b> → Source: <b>Deploy from a branch</b> → Branch: ' + code('main') + ' / ' + code('(root)') + ' → <b>Save</b>.',
      'Wait 1–2 minutes. Your site is live at ' + code('https://&lt;username&gt;.github.io/cloud-lab-site/') + '. Paste the URL below and click <b>Verify</b>.',
      'In the simulator → switch the <b>region</b> (top right), open at least 4 services, and in <b>Billing</b> create a <b>budget</b> with an email alert — the first thing to do on any real cloud account.',
    ],
    tasks: [
      { id: 'e1-url', text: 'Submit your live web page URL', check: S => !!S.ex1.url },
      { id: 'e1-live', text: 'Page verified online (contains your email)', check: S => !!S.ex1.verified },
      { id: 'e1-region', text: 'Switch the console to another region', check: S => !!S.flags.regionChanged },
      { id: 'e1-nav', text: 'Explore at least 4 Zephyra services', check: S => Object.keys(S.visited).filter(k => k.startsWith('zephyra:')).length >= 4 },
      { id: 'e1-budget', text: 'Create a budget with an email alert', check: () => L('budget').some(b => b.email) },
    ],
  },
  {
    id: 2, provider: 'zephyra', start: 'compute', title: 'Launch, configure and connect to a compute instance',
    objective: 'Create a key pair and a security group, launch a free-tier Linux server, SSH into it and serve a web page.',
    concepts: 'A <b>compute instance</b> is Infrastructure-as-a-Service: you rent a virtual machine and manage the OS yourself. A <b>key pair</b> replaces passwords for SSH. A <b>security group</b> is a stateful virtual firewall — by default it blocks all incoming traffic.',
    steps: [
      'Compute → <b>Key pairs</b> → Create key pair (RSA, .pem). The private key downloads — on real Zephyra you can never download it again.',
      'Compute → <b>Security groups</b> → Create: inbound <b>SSH (22)</b> from <b>My IP</b> and <b>HTTP (80)</b> from <b>Anywhere</b>.',
      'Compute → <b>Instances</b> → Launch instance: Zephyra Linux 2025 or Ubuntu, <b>z1.micro / z2.micro</b> (free tier), your key pair and security group.',
      'Click the instance name → <b>Connect</b>. Try ' + code('whoami') + ', ' + code('uname -a') + ', ' + code('df -h') + '.',
      'Install a web server. Zephyra Linux: ' + code('sudo dnf install -y nginx') + ' then ' + code('sudo systemctl start nginx') + '. Ubuntu: ' + code('sudo apt install -y nginx') + '.',
      'Optional: ' + code('echo "&lt;h1&gt;Hello from Compute&lt;/h1&gt;" | sudo tee /usr/share/nginx/html/index.html') + ' (Ubuntu: ' + code('/var/www/html/index.html') + ').',
      '<b>Open public IP in browser</b>. If it times out → check the security group. If refused → the web server is not running.',
      'Stop or terminate the instance when you are done (on real Zephyra, running instances use up free-tier hours).',
    ],
    tasks: [
      { id: 'e2-key', text: 'Create a key pair', check: () => L('keypair').length > 0 },
      { id: 'e2-sg', text: 'Security group allowing SSH (22) and HTTP (80)', check: () => L('secgroup').some(s => (s.inbound || []).some(r => r.type === 'SSH') && (s.inbound || []).some(r => r.type === 'HTTP')) },
      { id: 'e2-launch', text: 'Launch a free-tier instance with a key pair', check: () => L('vminst').some(i => ZPH.FREE.includes(i.itype) && i.key) },
      { id: 'e2-ssh', text: 'Connect to the instance over SSH', check: () => L('vminst').some(i => i.sshOk) },
      { id: 'e2-web', text: 'Install and start a web server', check: () => L('vminst').some(i => i.web?.running) },
      { id: 'e2-http', text: 'Open the web page via the public IP', check: () => L('vminst').some(i => i.httpOk) },
    ],
  },
  {
    id: 3, provider: 'zephyra', start: 'objstore', title: 'Create and manage Object Storage buckets — versioning & lifecycle',
    objective: 'Store objects in Object Storage, protect them with versioning, recover a deleted file, and automate cost savings with lifecycle rules.',
    concepts: '<b>Object Storage</b> stores unlimited files (objects) in buckets, 99.999999999% durability. <b>Versioning</b> keeps every version — deleting only adds a <b>delete marker</b>. <b>Lifecycle rules</b> move old data to cheaper storage classes (Infrequent Access, Archive) or delete it automatically.',
    steps: [
      'Object Storage → <b>Create bucket</b> with a globally unique name (e.g. ' + code('cclab-yourname-2026') + '). Keep Block Public Access ON.',
      'Open the bucket → <b>Edit versioning</b> → Enabled.',
      '<b>Upload object</b> ' + code('notes.txt') + '. Then upload ' + code('notes.txt') + ' <b>again</b> — check the details: two versions!',
      '<b>Delete object</b> notes.txt — a delete marker appears and the file looks gone.',
      '<b>Restore deleted object</b> (remove the delete marker) — the previous version is back.',
      '<b>Create lifecycle rule</b>: transition to INFREQUENT_ACCESS after 30 days, expire after 365 days.',
      'Bonus: enable <b>Static website hosting</b>, upload ' + code('index.html') + ', turn off Block Public Access and visit the endpoint.',
    ],
    tasks: [
      { id: 'e3-bucket', text: 'Create an Object Storage bucket', check: () => L('bucket').length > 0 },
      { id: 'e3-ver', text: 'Enable versioning', check: () => L('bucket').some(b => b.versioning === 'Enabled') },
      { id: 'e3-2ver', text: 'Have 2+ versions of the same object', check: () => L('bucket').some(b => { const c = {}; b.objects.filter(o => !o.marker).forEach(o => { c[o.key] = (c[o.key] || 0) + 1; }); return Object.values(c).some(n => n >= 2); }) },
      { id: 'e3-del', text: 'Delete an object (creates a delete marker)', check: S => !!S.flags.objDeleteMarker },
      { id: 'e3-restore', text: 'Restore the deleted object', check: S => !!S.flags.objRestored },
      { id: 'e3-life', text: 'Lifecycle rule with transition and expiration', check: () => L('bucket').some(b => b.lifecycle.some(l => l.tDays && l.eDays)) },
    ],
  },
  {
    id: 4, provider: 'zephyra', start: 'vpc', title: 'Design a VPC with subnets, route tables and NAT gateway',
    objective: 'Build a two-tier network: a public subnet reachable from the internet and a private subnet that can reach out only through a NAT gateway.',
    concepts: 'A <b>VPC</b> is your private network in Zephyra. A subnet is <b>public</b> only if its route table sends ' + code('0.0.0.0/0') + ' to an <b>Internet Gateway</b>. A <b>NAT gateway</b> (placed in a public subnet) lets private instances download updates without being reachable from the internet.',
    steps: [
      'VPC → <b>Create VPC</b>: ' + code('lab-vpc') + ', CIDR ' + code('10.0.0.0/16') + '.',
      '<b>Subnets</b>: ' + code('public-subnet') + ' ' + code('10.0.1.0/24') + ' (AZ a) and ' + code('private-subnet') + ' ' + code('10.0.2.0/24') + ' (AZ b).',
      '<b>Internet gateways</b> → create ' + code('lab-igw') + ' → open it → <b>Attach to VPC</b>.',
      '<b>Route tables</b> → create ' + code('public-rt') + ' with route ' + code('0.0.0.0/0 → lab-igw') + ', associate the public subnet.',
      '<b>NAT gateways</b> → create in the <b>public</b> subnet with a static public IP.',
      '<b>Route tables</b> → create ' + code('private-rt') + ' with route ' + code('0.0.0.0/0 → NAT gateway') + ', associate the private subnet.',
      'Check the Subnets tab: one shows <b>public</b>, the other <b>private (NAT)</b>. Delete the NAT gateway afterwards — it costs money on real Zephyra.',
    ],
    tasks: [
      { id: 'e4-vpc', text: 'Create a VPC (/16)', check: () => L('vpc').some(v => U.parseCidr(v.cidr)?.bits === 16) },
      { id: 'e4-subnets', text: 'Create 2+ subnets in the VPC', check: () => L('vpc').some(v => L('subnet').filter(s => s.vpc === v.id).length >= 2) },
      { id: 'e4-igw', text: 'Attach an Internet Gateway', check: () => L('igw').some(g => g.vpc) },
      { id: 'e4-public', text: 'Make a subnet public (route to IGW)', check: () => L('subnet').some(s => ZPH.isPublicSubnet(s.id)) },
      { id: 'e4-nat', text: 'Create a NAT gateway in a public subnet', check: () => L('nat').some(n => ZPH.isPublicSubnet(n.subnet)) },
      { id: 'e4-private', text: 'Route a private subnet through the NAT', check: () => L('subnet').some(s => ZPH.natRouted(s.id)) },
    ],
  },
  {
    id: 5, provider: 'zephyra', start: 'platform', title: 'Deploy a web application with App Platform',
    objective: 'Deploy an application without managing servers, configure it with environment properties, and roll out a new version.',
    concepts: '<b>App Platform</b> is Platform-as-a-Service: you upload code, Zephyra creates the compute instances, load balancer, auto scaling and monitoring. <b>Environment properties</b> pass configuration (like database hosts or modes) to your app as environment variables — never hard-code them.',
    steps: [
      'App Platform → <b>Create application</b> (e.g. ' + code('student-webapp') + ').',
      '<b>Environments</b> → Create: Web server, platform Node.js (or Python), <b>Sample application</b>, Single instance (free tier).',
      'Add environment properties such as ' + code('APP_ENV = production') + ' and ' + code('STUDENT_NAME = your name') + ' (at creation or via <b>Configure</b>).',
      '<b>Open environment URL</b> — the page shows your environment properties.',
      '<b>Upload and deploy</b> a new version (' + code('myapp-v2.zip') + ', label ' + code('v2') + ').',
      'Terminate the environment when finished.',
    ],
    tasks: [
      { id: 'e5-app', text: 'Create an application', check: () => L('paasapp').length > 0 },
      { id: 'e5-env', text: 'Launch an environment (health OK)', check: () => L('paasenv').some(e => e.status === 'Ready') },
      { id: 'e5-vars', text: 'Configure environment properties', check: () => L('paasenv').some(e => (e.envVars || []).length > 0) },
      { id: 'e5-open', text: 'Open the environment URL', check: () => L('paasenv').some(e => e.opened) },
      { id: 'e5-deploy', text: 'Deploy a new application version', check: () => L('paasenv').some(e => e.versions.length >= 2) },
    ],
  },
  {
    id: 6, provider: 'zephyra', start: 'identity', title: 'Configure IAM roles, users and policies',
    objective: 'Apply least-privilege access control: custom policies, groups, MFA-protected users, roles for Compute, and test permissions with the policy simulator.',
    concepts: '<b>IAM</b> controls who can do what. Users get permissions from <b>policies</b> (JSON documents) — best attached to <b>groups</b>. <b>Roles</b> give temporary credentials to services like compute instances, so no access keys are stored on servers. Evaluation: explicit <b>Deny</b> &gt; <b>Allow</b> &gt; implicit deny.',
    steps: [
      'IAM → <b>Policies</b> → Create a policy in JSON (the template allows read-only access to one bucket).',
      '<b>User groups</b> → Create ' + code('Developers') + ' and attach your policy (and/or ' + code('StorageReadOnlyAccess') + ').',
      '<b>Users</b> → Create a user with console access, a strong password, added to the group.',
      'Open the user → <b>Assign MFA device</b>.',
      '<b>Roles</b> → Create a role for <b>Service: Compute instances</b> with ' + code('StorageReadOnlyAccess') + '. Then Compute → your instance → <b>Modify IAM role</b> → attach it.',
      '<b>Policy simulator</b>: test ' + code('storage:GetObject') + ' (allowed) and ' + code('storage:DeleteBucket') + ' or ' + code('compute:RunInstances') + ' (denied) for your user.',
    ],
    tasks: [
      { id: 'e6-pol', text: 'Create a customer-managed policy', check: () => L('idpolicy').length > 0 },
      { id: 'e6-grp', text: 'Create a group with a policy attached', check: () => L('idgroup').some(g => (g.policies || []).length) },
      { id: 'e6-user', text: 'Create a console user in a group', check: () => L('iduser').some(u => u.console && (u.groups || []).length) },
      { id: 'e6-mfa', text: 'Enable MFA for a user', check: () => L('iduser').some(u => u.mfa) },
      { id: 'e6-role', text: 'Attach an IAM role to a compute instance', check: () => L('vminst').some(i => i.role && Store.get('idrole', i.role)) },
      { id: 'e6-sim', text: 'Policy simulator: one allowed and one denied result', check: S => !!(S.flags.simAllow && S.flags.simDeny) },
    ],
  },
  {
    id: 7, provider: 'cirrona', start: 'rg', title: 'Cirrona account setup and exploring the portal',
    objective: 'Get familiar with the Cirrona portal: organise resources with resource groups and tags, build a dashboard, watch your credit, and use Cloud Shell.',
    concepts: 'Cirrona hierarchy: <b>Tenant (Directory) → Subscription → Resource group → Resources</b>. Every resource lives in exactly one resource group.',
    steps: [
      '<b>Resource groups</b> → Create ' + code('rg-cclab-yourname') + ' in <b>Central India</b> with tags ' + code('owner') + ' and ' + code('course') + '.',
      '<b>Dashboard</b> → New dashboard with at least 3 tiles.',
      '<b>Cost Management</b> → check your remaining credit and forecast.',
      '<b>Cloud Shell</b> → run ' + code('cir account show') + ' and ' + code('cir group list -o table') + '.',
      'Explore at least 4 different services from the left menu.',
    ],
    tasks: [
      { id: 'e7-rg', text: 'Create a resource group with tags', check: () => L('rg').some(g => (g.tags || []).some(t => t.key && t.value)) },
      { id: 'e7-dash', text: 'Create a dashboard with 3+ tiles', check: () => L('dash').some(d => (d.tiles || []).length >= 3) },
      { id: 'e7-cost', text: 'Open Cost Management', check: S => !!S.flags.costViewed },
      { id: 'e7-cli', text: 'Run a cir command in Cloud Shell', check: S => !!S.flags.cirCli },
      { id: 'e7-nav', text: 'Explore at least 4 Cirrona services', check: S => Object.keys(S.visited).filter(k => k.startsWith('cirrona:')).length >= 4 },
    ],
  },
  {
    id: 8, provider: 'cirrona', start: 'vm', title: 'Deploy a Cirrona VM with NSG rules and SSH/RDP access',
    objective: 'Create a Linux (or Windows) virtual machine, control access with a network security group, connect over SSH/RDP and stop it to save cost.',
    concepts: 'An Cirrona VM gets a <b>network interface (NIC)</b> with a <b>network security group (NSG)</b>. NSG rules are evaluated by <b>priority</b> (100 = first). Unmatched inbound internet traffic hits the default <b>DenyAllInBound</b> rule. <b>Stop (deallocate)</b> to stop paying for compute.',
    steps: [
      'Make sure you have a resource group (Exercise 7).',
      '<b>Virtual machines</b> → Create: Ubuntu Server 24.04, <b>B1-small</b>, SSH public key, allow inbound port <b>SSH (22)</b>. (Windows: password + <b>RDP (3389)</b>.)',
      'Open the VM → <b>Connect</b>. Run ' + code('sudo apt update') + ' and ' + code('sudo apt install -y nginx') + '.',
      'Try <b>Browse http://&lt;public IP&gt;</b> — it times out! Port 80 is blocked by the NSG.',
      '<b>Network security groups</b> → your VM\'s NSG → <b>Add inbound security rule</b>: port 80, priority 310, Allow. Browse again — it works.',
      '<b>Stop (deallocate)</b> the VM when finished.',
    ],
    tasks: [
      { id: 'e8-vm', text: 'Create a B1-small virtual machine', check: () => L('cvm').some(v => v.size === 'B1-small') },
      { id: 'e8-nsg', text: 'NSG allows SSH (22) or RDP (3389)', check: S => L('cvm').some(v => { const n = Store.get('nsg', v.nsgId); return n && ['22', '3389'].some(p => CRH.nsgEval(n, 'Inbound', +p, S.myIp).access === 'Allow'); }) },
      { id: 'e8-connect', text: 'Connect to the VM (SSH or RDP)', check: () => L('cvm').some(v => v.connected) },
      { id: 'e8-http', text: 'Open port 80 and browse the web server', check: () => L('cvm').some(v => v.httpOk) },
      { id: 'e8-stop', text: 'Stop (deallocate) the VM', check: () => L('cvm').some(v => v.wasDeallocated) },
    ],
  },
  {
    id: 9, provider: 'cirrona', start: 'storage', title: 'Cirrona Blob Storage — storage accounts, containers and access tiers',
    objective: 'Create a storage account and private container, store blobs in different access tiers, archive and rehydrate data, automate tiering and share securely with SAS.',
    concepts: 'Blob <b>access tiers</b>: <b>Hot</b> (frequent access, highest storage cost) → <b>Cool</b> (≥30 days) → <b>Cold</b> (≥90 days) → <b>Archive</b> (offline, cheapest; must be <b>rehydrated</b> for hours before reading). A <b>SAS</b> token grants time-limited access without sharing account keys.',
    steps: [
      '<b>Storage accounts</b> → Create (globally unique, lowercase, e.g. ' + code('stcclabyourname') + '), Standard, LRS, Hot.',
      '<b>Containers & blobs</b> → + Container ' + code('documents') + ', access level <b>Private</b>.',
      'Open the container → <b>Upload blob</b> twice with different tiers (e.g. one Hot, one Cool).',
      '<b>Change blob tier</b> of one blob to <b>Archive</b>. Try <b>Download blob</b> — it fails!',
      '<b>Change blob tier</b> back to Hot (rehydrate) → <b>Complete rehydration</b>.',
      'Storage account → <b>Add lifecycle management rule</b> (Cool after 30 days, Archive after 90, delete after 365).',
      'Container → <b>Generate SAS</b> (Read only, 24 hours).',
    ],
    tasks: [
      { id: 'e9-acct', text: 'Create a storage account', check: () => L('stacct').length > 0 },
      { id: 'e9-ctr', text: 'Create a private container', check: () => L('container').some(c => c.access.startsWith('Private')) },
      { id: 'e9-tiers', text: 'Blobs in 2+ different access tiers', check: () => L('container').some(c => new Set(c.blobs.map(b => b.tier)).size >= 2) },
      { id: 'e9-rehydrate', text: 'Archive a blob and rehydrate it', check: S => !!S.flags.rehydrated },
      { id: 'e9-life', text: 'Add a lifecycle management rule', check: () => L('stacct').some(a => a.lifecycle.length) },
      { id: 'e9-sas', text: 'Generate a SAS URL', check: S => !!S.flags.sasMade },
    ],
  },
  {
    id: 10, provider: 'cirrona', start: 'vnet', title: 'Cirrona Virtual Network with subnets and NSGs',
    objective: 'Design a VNet with separate subnets, protect a subnet with a network security group, and verify traffic flow with Network Watcher.',
    concepts: 'A <b>VNet</b> is a private network; subnets segment it (e.g. web tier, database tier). NSGs can be attached to <b>subnets</b> and/or <b>NICs</b> — traffic must be allowed by both. <b>IP flow check</b> tells you exactly which rule allows or denies a packet.',
    steps: [
      '<b>Virtual networks</b> → Create ' + code('vnet-cclab') + ' with address space ' + code('10.1.0.0/16') + '.',
      '<b>Subnets</b> tab → + Subnet ' + code('snet-web') + ' ' + code('10.1.1.0/24') + ' and ' + code('snet-db') + ' ' + code('10.1.2.0/24') + '.',
      '<b>Network security groups</b> → Create ' + code('nsg-web') + '.',
      'Open it → <b>Add inbound security rule</b>: ' + code('Allow-HTTP') + ', priority 100, port 80, source *, Allow. Optionally a <b>Deny</b> rule for 3389.',
      '<b>Associate with subnet</b> → ' + code('snet-web') + '.',
      '<b>IP flow check</b>: test inbound port 80 from your IP (allowed) and port 22 or 3389 (denied).',
    ],
    tasks: [
      { id: 'e10-vnet', text: 'Create a virtual network', check: () => L('vnet').length > 0 },
      { id: 'e10-sub', text: 'Create 2+ subnets in one VNet', check: () => L('vnet').some(v => L('csubnet').filter(s => s.vnet === v.id).length >= 2) },
      { id: 'e10-rule', text: 'NSG with a custom inbound rule', check: () => L('nsg').some(n => (n.rules || []).some(r => r.direction === 'Inbound')) },
      { id: 'e10-assoc', text: 'Associate an NSG with a subnet', check: () => L('csubnet').some(s => s.nsg && Store.get('nsg', s.nsg)) },
      { id: 'e10-flow', text: 'IP flow check: one allowed and one denied', check: S => !!(S.flags.ipFlowAllow && S.flags.ipFlowDeny) },
    ],
  },
  {
    id: 11, provider: 'cirrona', start: 'app', title: 'Deploy a Cirrona Web App with scaling and monitoring',
    objective: 'Host a web app on Web Apps, deploy from GitHub, configure app settings, scale up/out with autoscale, and monitor with metrics and alerts.',
    concepts: '<b>Web Apps</b> is PaaS web hosting. The <b>Web app plan</b> is the compute: <b>scale up</b> = bigger tier (F1 → B1 → S1), <b>scale out</b> = more instances. <b>Autoscale</b> (Standard+) adds/removes instances based on metrics like CPU.',
    steps: [
      '<b>Web app plans</b> tab → Create ' + code('asp-cclab') + ' (Linux, <b>F1 Free</b>).',
      '<b>Web apps</b> → Create web app with a unique name, runtime Node or Python, on your plan.',
      'Open the app → <b>Deployment Center</b> → GitHub → your Exercise 1 repo → Save & deploy. Then <b>Browse</b>.',
      '<b>Configuration</b> → add an app setting, e.g. ' + code('APP_ENV = production') + '.',
      'Plan → <b>Scale out</b> on F1 fails! <b>Scale up</b> to <b>S1</b>, then scale out to 2 instances.',
      'Plan → <b>Autoscale</b>: min 1, max 3, scale out when CPU &gt; 70%.',
      'Web app → <b>Metrics</b>, then <b>Create alert rule</b> (CPU &gt; 80% → email).',
      'Scale back down to F1 when done (S1 costs ~$70/month on real Cirrona).',
    ],
    tasks: [
      { id: 'e11-app', text: 'Create an Web app plan and web app', check: () => L('webapp').length > 0 },
      { id: 'e11-deploy', text: 'Deploy code via Deployment Center', check: () => L('webapp').some(a => a.deployments.length) },
      { id: 'e11-settings', text: 'Add an application setting', check: () => L('webapp').some(a => a.settings.length) },
      { id: 'e11-scale', text: 'Scale up to S1+ and run 2+ instances', check: () => L('plan').some(p => ['S1', 'P1'].includes(p.sku) && (p.instances >= 2 || (p.autoscale && p.autoscale.max >= 2))) },
      { id: 'e11-auto', text: 'Configure an autoscale rule', check: () => L('plan').some(p => p.autoscale) },
      { id: 'e11-monitor', text: 'View metrics and create an alert rule', check: () => L('webapp').some(a => a.metricsViewed && a.alerts.length) },
    ],
  },
  {
    id: 12, provider: 'cirrona', start: 'directory', title: 'Manage identities and access control with Cirrona Directory',
    objective: 'Create users and groups in Cirrona Directory, grant least-privilege access with RBAC, and require multi-factor authentication.',
    concepts: '<b>Cirrona Directory</b> is Cirrona\'s identity service. <b>Authentication</b> = who you are (passwords + MFA). <b>Authorization</b> = what you can do (<b>RBAC</b> role assignments at a scope). Assign roles to <b>groups</b>, not individuals.',
    steps: [
      'Cirrona Directory → <b>Users</b> → New user (at least 2), e.g. department ' + code('CSE') + '. Note the temporary passwords.',
      '<b>Groups</b> → New <b>Security</b> group ' + code('CSE-Students') + ' — Assigned (add members) or Dynamic (' + code('user.department -eq "CSE"') + ').',
      '<b>Role assignments (IAM)</b> → Add: role <b>Reader</b>, scope your resource group, assign to the group.',
      'Require MFA: open a user → <b>Per-user MFA</b> → Enforced, or create a <b>Conditional Access</b> policy (Require MFA, state <b>On</b>).',
      '<b>Check access</b> for a user on the resource group — they get Reader through the group.',
    ],
    tasks: [
      { id: 'e12-users', text: 'Create 2+ users', check: () => L('diruser').length >= 2 },
      { id: 'e12-group', text: 'Security group with 2+ members', check: () => L('dirgroup').some(g => g.type === 'Security' && CRH.groupMembers(g).length >= 2) },
      { id: 'e12-rbac', text: 'Assign a role on a resource group', check: () => L('rbac').some(a => a.scope !== 'subscription') },
      { id: 'e12-mfa', text: 'Require MFA (per-user or Conditional Access)', check: () => L('diruser').some(u => u.mfa !== 'Disabled') || L('capol').some(p => p.state === 'On' && p.grant.includes('multifactor')) },
      { id: 'e12-check', text: 'Use Check access to verify permissions', check: S => !!S.flags.checkAccess },
    ],
  },
];

// ============================================================
//  Progress — latches completed tasks and reports them
// ============================================================
const Progress = {
  evaluate() {
    const S = Store.S;
    if (!S) return false;
    let changed = false;
    for (const ex of EXERCISES) {
      for (const t of ex.tasks) {
        if (S.done[t.id]) continue;
        let ok = false;
        try { ok = !!t.check(S); } catch { ok = false; }
        if (ok) {
          S.done[t.id] = U.now();
          changed = true;
          Tracker.event('task', { exercise: ex.id, task: t.id, text: t.text, tasksDone: Object.keys(S.done).length });
          UI.toast('✅ ' + t.text, 'ok');
        }
      }
      if (!S.exDone[ex.id] && ex.tasks.every(t => S.done[t.id])) {
        S.exDone[ex.id] = U.now();
        changed = true;
        Tracker.event('exercise', { exercise: ex.id, title: ex.title, tasksDone: Object.keys(S.done).length });
        UI.toast(`🎉 Exercise ${ex.id} complete!`, 'ok', 6000);
      }
    }
    if (changed) Store.persist();
    return changed;
  },
  stats(ex) {
    const done = ex.tasks.filter(t => Store.S.done[t.id]).length;
    return { done, total: ex.tasks.length, complete: !!Store.S.exDone[ex.id] };
  },
};
