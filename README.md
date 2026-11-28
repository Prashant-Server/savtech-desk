# Savtech Desk

One Cloudflare Worker + D1 database. No other service is needed.

- `public/` – the website (served as static assets)
- `worker/index.js` – backend: logins, roles, shared data and sync
- `wrangler.jsonc` – Cloudflare config (Worker, assets, D1 database `savtech-desk-db`)
- `supabase/` – the original Supabase version, kept for reference only (not used)

## Deploy
Workers & Pages → Create application → Import a repository → `savtech-desk`
- Build command: *(empty)*
- Deploy command: `npx wrangler deploy`

The database is created automatically on first deploy and its tables on the first request.

## First use
Open the site right after deploying. The first screen says "First-time setup": create your login. **That first login becomes the Owner**, so do this before sharing the address.
Then use **Manage logins** (top bar, Owner only) to add engineers, finance and site in-charge, set roles and reset passwords.
