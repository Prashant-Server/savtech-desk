/* Savtech Desk now runs entirely on Cloudflare (Worker + D1 database). Nothing to paste here. */
window.SRM_CONFIG = {
  url: location.origin,   // the app's own address: the Worker answers /auth and /rest
  anonKey: "savtech",     // not a secret; kept because the pages expect a value
  ai: true,               // photo / PO reading by AI: works once the Owner saves an AI key in Manage logins
  vapidPublic: ""         // phone notifications are off in this edition
};
