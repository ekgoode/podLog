# podlog

A mobile-first web app for logging Magic: The Gathering Commander games in one pod.

This is the skeleton: a status page that shows whether the database is connected,
which environment you're looking at (Production or Preview), and how many rows each
table has. Add it to your home screen from Safari's Share menu.

Built with TypeScript, React and Vite, served by a Cloudflare Worker with a D1 database.
See [CLAUDE.md](CLAUDE.md) for how the project is laid out and deployed.

## Cloudflare setup (browser only)

1. **Database IDs.** In GitHub, open `wrangler.jsonc`, tap the pencil icon, and
   replace `<PROD_ID>` and `<PREVIEW_ID>` with the IDs of `podlog-prod` and
   `podlog-preview` (Cloudflare dashboard → Storage & Databases → D1 → open the
   database → copy its ID). Until you do, every deploy stops with a clear error
   and changes nothing.
2. **Connect the repo.** Cloudflare dashboard → Workers & Pages → `podlog` →
   Settings → Build → connect this GitHub repository. Use:
   - Build command: `npm run build`
   - Deploy command: `npm run deploy`
   - Non-production branch deploy command: `npm run deploy:preview`
   - Production branch: `main`. Turn on builds for non-production branches.
   - Root directory: leave empty (`/`).
3. **API token for builds.** Migrations need D1 access. Under Build → API token,
   make sure the token has **D1: Edit** as well as **Workers Scripts: Edit**. If the
   first build fails at the migrations step with an authentication error, this is why.
4. **Preview URLs.** Settings → Domains & Routes: leave `workers.dev` and Preview
   URLs on.
5. **Never promote a preview version to production** from the Deployments tab. A
   preview version is bound to `podlog-preview`, so production would show preview
   data. Production should only ever change by pushing to `main`.
