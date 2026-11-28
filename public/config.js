/* Savtech Desk now runs entirely on Cloudflare (Worker + D1 database). Nothing to paste here. */
window.SRM_CONFIG = {
  url: location.origin,   // the app's own address: the Worker answers /auth and /rest
  anonKey: "savtech",     // not a secret; kept because the pages expect a value
  ai: false,              // photo/PO reading by AI is off in this edition
  vapidPublic: ""         // phone notifications are off in this edition
};
