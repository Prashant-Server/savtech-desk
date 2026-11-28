# Savtech Desk

Static web app (Supabase backend), served from `public/` on Cloudflare.

- `public/` – the website
- `wrangler.jsonc` – Cloudflare config (serves `public/` as static assets)
- `supabase/sql/1_schema.sql` – database schema
- `supabase/functions/` – Edge Functions (`ai`, `notify`)
- `docs-setup.md` – full setup guide (use Cloudflare instead of Netlify for step 6)

## Deploy on Cloudflare (Workers, from this repo)
Workers & Pages → Create application → Import a repository → `savtech-desk`
- Project name: `savtech-desk`
- Build command: *(leave empty)*
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

## Before first use
Edit `public/config.js`: set your Supabase Project URL and anon key. Then set Supabase → Authentication → URL Configuration → Site URL to your Cloudflare address.
