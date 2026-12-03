// ============================================================
//  CloudLab Portal — configuration (edit this file once)
//  See README.md → "Setup" for how to get each value.
// ============================================================
window.CONFIG = {
  COURSE: '24CS2013 · Cloud Computing Laboratory',
  INSTITUTION: 'Department of Computer Science and Engineering',

  // Google sign-in: OAuth 2.0 Client ID (Web application) from Google Cloud Console.
  // Leave empty to run in DEMO mode (no sign-in, no tracking) — useful for testing.
  GOOGLE_CLIENT_ID: '',

  // Tracking backend: the Web App URL of the Apps Script bound to your Google Sheet
  // (ends with /exec). Leave empty to disable tracking.
  APPS_SCRIPT_URL: '',

  // Only accounts from these email domains may sign in (teachers listed in the
  // Apps Script are always allowed). Use [] to allow any Google account.
  ALLOWED_DOMAINS: ['karunya.edu.in'],
};
