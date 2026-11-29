# Savtech Desk

One app: Home, Service Reports, Field Ops and Spares Price Desk, all on one Cloudflare Worker + D1 database. No other service is needed.

- `public/` – the website (served as static assets)
- `worker/index.js` – backend: logins, roles, shared data, visit sync, change history, spares/prices, quotation drafts, phone notifications, AI reader
- `wrangler.jsonc` – Cloudflare config (Worker, assets, D1 database `savtech-desk-db`, daily 8:00 AM IST reminder)
- `supabase/` – the original Supabase version, kept for reference only (not used)

## Deploy
Workers & Pages → Create application → Import a repository → `savtech-desk`. Build command empty, deploy command `npx wrangler deploy`.
Every push to `main` redeploys. The database and its tables are created automatically.

## First use
1. Open the site straight after deploying and create the first login. **It becomes the Owner**, so do this before sharing the address.
2. **Manage logins** (top bar, Owner only): add people, set roles, reset passwords, switch logins off, put an earlier version of any record back (Change history), and save the AI key.
3. Phones: open the site, press "Turn on notifications" (iPhone/iPad: first Share → Add to Home Screen).

## Who sees what
Owner, Site in-charge, Finance: everything, including spare prices. Engineer: Service Reports, own Field Ops visits and reports; never receives a spare price (enforced on the server).
