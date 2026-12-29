# podlog

A mobile-first web app for logging Magic: The Gathering Commander games in one pod.

Everyone signs in with their email (a one-time code from Cloudflare Access, no
passwords) and gets an account. Accounts belong to pods: the owner invites people
with a link and makes them editors or members. Each pod has its own players,
decks and games: start a game when you sit down, tap players out as they're
knocked out, and record the winner, or log a finished game afterwards.
Commanders are suggested as you type, and each deck's colors are looked up on
[Scryfall](https://scryfall.com). Add podlog to your home screen from Safari's Share menu.

Built with TypeScript, React and Vite, served by a Cloudflare Worker with a D1 database.
See [CLAUDE.md](CLAUDE.md) for how the project is laid out and deployed.

## Cloudflare setup (browser only)

1. **Database IDs** are already set in `wrangler.jsonc` (`podlog-prod` at the top
   level, `podlog-preview` under `env.preview`). If you ever recreate a database,
   update its ID there.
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

## Sign-in setup (Cloudflare Access, browser only)

podlog won't deploy until this is done (the deploy script stops with a message), and
a deployed podlog without it lets nobody in.

1. **Zero Trust.** In the Cloudflare dashboard, open **Zero Trust**. If it's your
   first time, pick a team name (this becomes `<team>.cloudflareaccess.com`) and the
   **Free** plan (up to 50 people). It may ask for a payment method even for Free.
2. **Turn on Access for production.** Workers & Pages → `podlog` → Settings →
   Domains & Routes. On the `workers.dev` row, enable **Cloudflare Access**. The
   dialog shows an **audience (AUD) tag** (64 characters) and your team domain.
   Copy both.
3. **Turn on Access for previews.** On the **Preview URLs** row, enable Cloudflare
   Access too. Copy that AUD tag as well (it's different).
4. **Who may sign in.** Zero Trust → Access → Applications. For each of the two
   podlog applications, edit the policy so its rule **includes Everyone** (anyone
   can sign in, but only sees pods they're invited to), or list specific emails.
   Under Login methods, make sure **One-time PIN** is on.
5. **How long people stay signed in.** In the same application settings, set the
   session duration (for example 1 month).
6. **Send Claude the team domain and both AUD tags.** They aren't secret; they go in
   `wrangler.jsonc` as `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.

### Claiming the players and decks you already have

The players and decks from before accounts are moved into a pod called "Our pod"
with no owner. After the deploy, open the build log (Workers & Pages → `podlog` →
Deployments, latest build) and find **has no owner yet** near the end: it shows a
claim code. In podlog, choose **Claim a pod** and enter it. The code works once,
for 7 days; every deploy prints a fresh one until the pod is claimed. Previews have
their own code in their own build logs.
