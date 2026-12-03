# Cloud Lab Portal — 24CS2013 Cloud Computing Laboratory

A browser portal where students do all 12 lab exercises **without any paid cloud account**. Exercises 2–12 run on two simulated cloud providers, **Zephyra Cloud** and **Cirrona Cloud**. Both are fictional and created for teaching, so the portal uses no real cloud brand.

| Exercise | How it runs |
|---|---|
| 1 — Host a web page on the cloud | **Real cloud hosting**: each student publishes a page on GitHub Pages (free); the portal verifies it is live and contains their email |
| 2–6 — Compute instances, Object Storage, VPC, App Platform (PaaS), IAM | **Zephyra Cloud** simulator |
| 7–12 — Portal & resource groups, VM + NSG, Blob Storage, VNet, Web Apps, Directory (identity) | **Cirrona Cloud** simulator |

The simulator enforces the real rules (security group and NSG ports, CIDR ranges, subnet routing, bucket naming, password policies, IAM policy evaluation, tier limits for scaling, archive rehydration…) and shows realistic errors, so students learn *why* things fail. Every exercise has auto-checked tasks.

**Tracking:** students sign in with Google. Logins, active minutes, every completed task and exercise, and the Exercise 1 URL go to **your Google Sheet**. Teachers also get a **Class dashboard** inside the portal (CSV export included).

Everything runs on free services: GitHub Pages (hosting), Google Sign-In, Google Apps Script + Sheets (tracking).

---

## Setup (about 20 minutes, once)

### 1. Put the portal on GitHub Pages
1. Create a **public** repository on your GitHub account, e.g. `cloud-lab-portal`.
2. Upload / push all files in this folder (keep the folder structure: `index.html`, `css/`, `js/`, `student-site-template/`, `.nojekyll`).
3. Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)` → Save.
4. Your portal URL: `https://<your-username>.github.io/cloud-lab-portal/`

Until steps 2–4 below are done, the portal runs in **demo mode** (name + email form, no tracking) so you can try it immediately.

### 2. Create the Google Sign-In client ID (free, no billing)
1. Open <https://console.cloud.google.com/> → create a project (e.g. *Cloud Lab Portal*).
2. **APIs & Services → OAuth consent screen**:
   - If your college Google Workspace allows it, choose **Internal** (only college accounts can sign in).
   - Otherwise choose **External**, fill in app name + your email, scopes: leave the defaults (email, profile, openid), then **Publish app**. Only basic scopes are used, so no Google verification is needed. (If you leave it in *Testing*, only the test users you list can sign in.)
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → *Web application*.
   - **Authorized JavaScript origins**: `https://<your-username>.github.io` and (for local testing) `http://localhost:8000`
4. Copy the **Client ID** (`….apps.googleusercontent.com`).

### 3. Create the tracking sheet (Google Apps Script)
1. Create a new Google Sheet, e.g. *Cloud Lab Progress*.
2. **Extensions → Apps Script** → delete the sample code → paste the contents of [`apps-script/Code.gs`](apps-script/Code.gs).
3. Edit the three settings at the top **in the Apps Script editor** (not in the public repo):
   - `CLIENT_ID` — from step 2
   - `ALLOWED_DOMAINS` — your students' email domain(s), e.g. `['karunya.edu.in']`
   - `TEACHERS` — your email(s); teachers can sign in with any domain and open the Class dashboard
4. **Deploy → New deployment** → type **Web app** → *Execute as*: **Me** → *Who has access*: **Anyone** → Deploy → authorise.
5. Copy the **Web app URL** (ends with `/exec`).

> "Anyone" only means the URL accepts requests. Every request must carry a valid Google sign-in token for your client ID, which the script verifies with Google, so nobody can write to your sheet without signing in.

### 4. Configure the portal
Edit [`js/config.js`](js/config.js):
```js
GOOGLE_CLIENT_ID: '1234-abc.apps.googleusercontent.com',
APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfy.../exec',
ALLOWED_DOMAINS: ['karunya.edu.in'],
```
Commit. Within a minute the live portal uses Google sign-in and tracking.

**If you change `Code.gs` later:** Deploy → *Manage deployments* → edit → Version: *New version*, so the `/exec` URL stays the same.

---

## What you see in the Google Sheet

| Sheet | Contents |
|---|---|
| **Students** | One row per student: name, email, first/last seen, logins, active minutes, tasks done, exercises done, Exercise 1 URL + verified, and the completion time of each exercise (Ex1–Ex12) |
| **Events** | Time-stamped log of every login, task, exercise completion and URL submission |
| **State** | Each student's saved simulator state, so progress follows them across computers |

Active minutes are counted only while the portal tab is visible and the student has used the mouse or keyboard in the last 2 minutes.

## Notes for instructors
- **Exercise 1 verification:** the portal downloads the student's page and checks that it contains their email (the starter page already does). If a page cannot be fetched automatically, it is marked *Pending* and you can open the link from the dashboard.
- **Integrity:** tasks are checked in the student's browser. A determined student with browser developer tools could fake progress. Use the dashboard for monitoring, and use viva or demos for grading.
- **Moving to real clouds:** the simulated consoles follow the same concepts and workflow as the major commercial clouds, so students who later get free student cloud credits can repeat the exercises there.
- **Local testing:** serve the folder over HTTP (e.g. `npx http-server -p 8000`) and open `http://localhost:8000`. Opening `index.html` directly from disk will not work.

## Files
```
index.html                    portal page
css/style.css                 styles (light + dark)
js/config.js                  ← your settings
js/core.js                    utilities, state, Google sign-in, tracking client
js/ui.js                      forms, modals, terminal, browser window
js/console.js                 simulator console framework + Linux shell
js/services-zephyra.js        Zephyra: Compute, Object Storage, VPC, App Platform, IAM, Billing, Cloud Shell
js/services-cirrona.js        Cirrona: Resource groups, Dashboard, Cost, Cloud Shell, VMs, Storage, VNet, NSG, Web Apps, Directory
js/exercises.js               the 12 exercises: guides + auto-checked tasks
js/app.js                     login, dashboard, exercise view, teacher view
student-site-template/        starter page students publish in Exercise 1
apps-script/Code.gs           tracking backend (paste into Apps Script)
```

*Educational simulator. Zephyra Cloud and Cirrona Cloud are fictional providers.*
