# Public blueprint library and Vercel

The app publishes blueprints to a public Supabase table without requiring accounts. The browser uses only the Supabase project URL and publishable key; never put a Supabase secret key in a `VITE_*` variable.

## Supabase setup

1. Open the Supabase project `ezzywwllqjrhbcbjlhkd`.
2. In **SQL Editor**, run [`supabase/migrations/202606080001_create_public_blueprints.sql`](./supabase/migrations/202606080001_create_public_blueprints.sql).
3. Keep the project's publishable key. The local `.env.local` is prefilled with the project URL and the publishable key provided for this app. `.env.local` is ignored by Git.

The migration enables public reads and anonymous inserts. It restricts names, descriptions, part counts, and blueprint size at the database level. Since there is no login, submissions are public and cannot be reliably attributed to or deleted by their creator; this setup also does not provide per-IP rate limiting or spam moderation.

## Local development

Run `npm install`, then `npm run dev`. To configure another project, copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

## Vercel deployment

1. Import this repository into Vercel with the project root as the root directory.
2. Use the Vite defaults: build command `npm run build` and output directory `dist`.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in Vercel's Environment Variables for Preview and Production (and Development if desired).
4. Deploy. The included `vercel.json` routes app paths to the Vite SPA entry point.
5. Add the custom domain in Vercel when it is available; no domain is hard-coded into the app.

No Supabase secret key or `@supabase/server` dependency is needed for this browser-only, public-read/public-insert design.
