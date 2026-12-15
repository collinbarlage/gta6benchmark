# gta6benchmark

User-submitted PC benchmark numbers for GTA 6 Xbox-to-PC compatibility layers and launchers.
Strictly hardware telemetry: this project does not host, link to or reference game binaries, torrents or leaked files.

- **Frontend:** React 19 + TypeScript + Vite + Tailwind v4 → Firebase Hosting (behind Cloudflare)
- **Backend:** 2nd-gen Cloud Functions (Node 22, TypeScript) + Cloud Firestore
- **Cost:** scales to zero; every function has `maxInstances: 5`; the public leaderboard reads only pre-aggregated `summaries` docs

```
src/shared/        Types, enums, hardware lists, validation, histogram stats, aggregate math (used by web + functions)
src/               React app (pages/, components/, lib/)
functions/src/     submitBenchmark, deleteMyData, scrubIpHashes (+ core transaction logic and tests)
functions/scripts/ seed / purge / rebuild-summaries admin scripts
fixtures/          sample fixture data for `npm run seed`
firestore.rules    benchmarks + rate_limits private, summaries + hw_summaries public read-only
firebase.json      Hosting (SPA + /api/* rewrites + security headers), Functions, emulator config
```

## How it works

| Collection | Access | Doc ID |
|---|---|---|
| `benchmarks` | private (Admin SDK only) | `{device_hash}_{port_runtime}_{runtime_version}_{resolution}` |
| `summaries` | public read, no client writes | `{port_runtime}_{gpu}_{resolution}` |
| `hw_summaries` | public read, no client writes | `{port_runtime}_{gpu}_{cpu}_{ram_gb}gb_{resolution}` |
| `rate_limits` | private, TTL on `expires_at` | `{ip_hash}` (and `{ip_hash}_delete` for erasure calls) |

`POST /api/submitBenchmark` runs these steps in order:
1. Verify the Turnstile token with Cloudflare `siteverify`. Nothing touches Firestore before this passes.
2. Validate the payload with the same validator the form uses (`src/shared/validation.ts`).
3. Compute `HMAC-SHA256(HASH_PEPPER, device_token)` and `HMAC-SHA256(HASH_PEPPER, ip)` (IP from `cf-connecting-ip`, falling back to `x-forwarded-for`).
4. Run one Firestore transaction that:
   - checks and bumps the rate limit (5/hour per IP hash)
   - upserts the benchmark
   - removes the old score from its summary if this is a replacement (including the case where the GPU changed)
   - adds the new score to `sample_count`, `avg_fps_sum`, `low_fps_sum` and `fps_buckets`, plus the rendered-FPS versions `base_fps_sum`, `base_low_sum` and `base_fps_buckets`

Every step that touches `summaries` does the same to `hw_summaries`, which holds the same aggregates split by CPU and RAM. The leaderboard reads `summaries` by default and switches to `hw_summaries` only when the **More** filters (CPU / RAM) are set, merging those docs back into one row per layer + GPU + resolution.

A summary that drops to 0 samples is deleted.

`POST /api/deleteMyData` deletes every benchmark for the device hash and decrements their summaries in one transaction. The browser then rotates its `gta6bench_device_token`.

`scrubIpHashes` runs daily and sets `ip_hash` to null on rows 30 days after their last write. It uses an `ip_hash_expires_at` field so the scrub needs only a single-field range query, with no composite index.

The leaderboard computes mean, median, p10 and p90 client-side from `fps_buckets` (the histogram of `Math.round(avg_fps)`).

### Frame generation
When `frame_gen` is on, the submitter also picks `frame_gen_multiplier`: **2** (DLSS 3, FSR 3 or XeSS frame gen) or **3** / **4** (DLSS 4 Multi Frame Generation). It must be null when frame gen is off. The server derives the *rendered* FPS, which is what the GPU actually produces without generated frames:

```
base_fps             = avg_fps / frame_gen_multiplier          (= avg_fps when frame gen is off)
base_one_percent_low = one_percent_low / frame_gen_multiplier
```

Both are stored on the benchmark and aggregated into `base_fps_sum`, `base_low_sum` and `base_fps_buckets` on the summary. The leaderboard defaults to the **Rendered** view, so a 4x frame-gen result can't outrank a faster GPU running natively. A **Displayed** toggle shows FPS as seen on screen.

Rendered FPS is measured *with frame gen running*, so it is slightly lower than the same card would score with frame gen switched off, because frame gen has its own overhead. The rendered values are always recomputed from `avg_fps` and the multiplier (`renderedFps()` in `src/shared/aggregate.ts`), so adding and removing a sample from a summary always uses identical numbers.

---

## Local development

There is **one Firestore database** (production). Locally you run the **Functions emulator** and Vite. The emulated functions read and write the real Firestore, and the web app reads the real `summaries`. No Firestore emulator or Java is needed.

### One-time setup

1. **Install dependencies** (this also installs `functions/`):
   ```bash
   npm install
   ```
2. **Log in to Firebase** and confirm the project ID in `.firebaserc` (default `gta6-benchmark`):
   ```bash
   npx firebase login
   ```
3. **Create Firestore** in the console (Build → Firestore → Create database, *Native mode*). Pick a US location such as `nam5` or `us-central1` so it is close to the functions. Then deploy the security rules:
   ```bash
   npx firebase deploy --only firestore:rules
   ```
4. **Add the web app config.** Firebase console → Project settings → Your apps → add a Web app. Copy the values into `.env.local`:
   ```bash
   cp .env.example .env.local   # then fill in VITE_FIREBASE_API_KEY and VITE_FIREBASE_APP_ID
   ```
5. **Local secrets.** `functions/.secret.local` (gitignored) is read only by the emulator:
   ```
   HASH_PEPPER=<any random string for local use>
   TURNSTILE_SECRET=1x0000000000000000000000000000000AA   # Cloudflare's always-pass test secret
   ```
   `.env.development` and `.env.devmode` already use the matching always-pass test **site** key `1x00000000000000000000AA`.

### Run it

```bash
npm run dev       # production rules: 1 entry per device/layer/version/res, 5 posts/hour
```
```bash
npm run devmode   # DEV MODE: every post is a new row, no rate limit
```

Both commands build the functions, start the Functions emulator on `:5001`, run `tsc --watch` for the functions, and start Vite on http://localhost:5173. Vite proxies `/api/*` to the emulator, the same way Hosting rewrites do in production.

**About dev mode.** The frontend sends an `x-gta6bench-dev: 1` header. The functions honor it **only inside the emulator** (`FUNCTIONS_EMULATOR=true`), so deployed functions ignore it. Dev rows get a random suffix on their doc ID and `source: "dev"`. Because they go into the real database, clean them up afterwards:
```bash
npm run purge:dev
```

**Credentials.** The emulator uses your `firebase login` credentials to reach production Firestore. If a submit hangs and the log shows `Google API requested! … 169.254.169.254`, the emulator could not find credentials. Run:
```bash
gcloud auth application-default login
```
or set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key file. Never commit that file (`service-account*.json` is gitignored).

**Note:** the local `HASH_PEPPER` is different from production, so device hashes created locally won't match production ones. *Delete My Data* run locally only finds rows that were submitted locally.

### Fixture data

```bash
npm run seed -- ../fixtures/sample.json   # path is relative to functions/
```
```bash
npm run purge:fixtures                    # remove every fixture row
```
If summaries ever drift from the raw benchmarks, or a new summary collection is added (as `hw_summaries` was), rebuild both from scratch:

```bash
npm run rebuild-summaries              # dry run: prints counts
npm run rebuild-summaries -- --write   # replace summaries + hw_summaries
```

Seeding uses the same transaction code as `submitBenchmark`, so summaries stay consistent. Rows are tagged `source: "fixture"` and have a `fixture-…` device hash. The seed and purge scripts use Application Default Credentials (`gcloud auth application-default login` or `GOOGLE_APPLICATION_CREDENTIALS`). They print which project they are about to write to.

### Tests and checks

```bash
npm test           # vitest: histogram median/percentiles, aggregates, validation, transaction logic, Turnstile/IP helpers
```
```bash
npm run typecheck
```
```bash
npm run build
```

The transaction tests run `submitBenchmarkTx` and `deleteMyDataTx` against an in-memory store that enforces Firestore's "all reads before writes" rule. They include a randomized test that checks summaries always equal a recomputation from the raw rows.

---

## Production setup

### 1. Cloudflare Turnstile keys
1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. **Hostnames:** your custom domain (e.g. `gta6benchmark.com`), `gta6-benchmark.web.app` and `gta6-benchmark.firebaseapp.com`.
3. **Widget mode: Managed.** The app renders it with `appearance: "interaction-only"`, so most visitors never see it.
4. Put the **site key** (public) in `.env.production` as `VITE_TURNSTILE_SITE_KEY`.
5. Store the **secret key** as a Firebase secret (next step).

### 2. Firebase secrets (Secret Manager)
```bash
openssl rand -hex 32            # generate a pepper and keep it in a password manager
```
```bash
npx firebase functions:secrets:set HASH_PEPPER
```
```bash
npx firebase functions:secrets:set TURNSTILE_SECRET
```
**Never rotate `HASH_PEPPER` after launch.** If it changes, existing rows can no longer be matched for de-duplication or erasure.

### 3. Firestore TTL for `rate_limits`
Console: Firestore → **Time-to-live** → *Create policy* → collection group `rate_limits`, timestamp field `expires_at`. Or with gcloud:
```bash
gcloud firestore fields ttls update expires_at --collection-group=rate_limits --enable-ttl --project=gta6-benchmark
```
TTL deletion is lazy (usually within about 24h of expiry). That is fine: the rate-limit logic checks `window_start` itself, so TTL only does housekeeping.

### 4. Deploy
```bash
npm run deploy          # = firebase deploy: rules, indexes, functions, hosting
```
The first deploy enables Cloud Build, Artifact Registry, Cloud Scheduler (for `scrubIpHashes`) and Secret Manager, and asks to grant the functions access to the secrets. When the CLI offers an **Artifact Registry cleanup policy**, accept it so old build images don't pile up storage costs (or run `npx firebase functions:artifacts:setpolicy`).

Then add a **budget alert** (Google Cloud console → Billing → Budgets & alerts, e.g. $5/month). Cloud Scheduler includes 3 free jobs per billing account; this project uses one.

### 5. Cloudflare in front of Firebase Hosting
Cloudflare can only proxy a **custom domain** that uses Cloudflare DNS. `*.web.app` cannot be proxied and stays reachable directly.

1. Firebase console → Hosting → **Add custom domain** and copy the DNS records it shows.
2. Create those records in Cloudflare DNS with the proxy **off** (grey cloud), and wait until Firebase shows the domain as connected and the certificate is minted.
3. Switch the records to **Proxied** (orange cloud). Set SSL/TLS mode to **Full (strict)**.
4. If Firebase later reports certificate renewal problems, set the records back to grey cloud until renewal completes.
5. Caching: Cloudflare doesn't cache HTML or POSTs by default. Optionally add a Cache Rule: `starts_with(http.request.uri.path, "/api/")` → *Bypass cache*.

**WAF custom rules** (Security → WAF → Custom rules; Free plan allows 5):

| # | Expression | Action |
|---|---|---|
| 1 | `starts_with(http.request.uri.path, "/api/") and http.request.method ne "POST"` | Block |
| 2 | `starts_with(http.request.uri.path, "/api/") and not any(http.request.headers["content-type"][*] contains "application/json")` | Block |
| 3 | `starts_with(http.request.uri.path, "/api/") and cf.client.bot` | Block (verified crawlers have no reason to POST) |
| 4 | `starts_with(http.request.uri.path, "/api/") and http.request.body.size gt 4096` | Block (on Free plans without body fields, skip this) |

**Rate limiting rule** (Security → WAF → Rate limiting rules; Free plan: 1 rule, 10-second period):
- Expression: `http.request.uri.path in {"/api/submitBenchmark" "/api/deleteMyData"}`
- Characteristics: **IP**. Threshold: **4 requests / 10 seconds**. Action: **Block** for 10 seconds.

This is a burst guard at the edge. The 5 per hour limit is enforced by the function.

**Bot Fight Mode:** leave it **off**. On the Free plan it can't be skipped per path, and its JS challenges can break `fetch()` POSTs to `/api/*`. Turnstile already covers bots.

### Hardening note: origin bypass
Someone can call the function directly (via `gta6-benchmark.web.app/api/...` or the `run.app` URL) and send a forged `cf-connecting-ip`, which lets them dodge the per-IP rate limit. Every submission still needs a valid, single-use Turnstile token, so the impact is small. To close the gap:
1. Add a Cloudflare **Transform Rule** that sets a secret request header (e.g. `x-edge-auth`).
2. Store the same value as a Firebase secret.
3. Change `getClientIp` in `functions/src/security.ts` to trust `cf-connecting-ip` only when that header matches.

### Content-Security-Policy
`firebase.json` sends a strict CSP that allows only `self`, `challenges.cloudflare.com` (Turnstile) and `firestore.googleapis.com`. If you add analytics, fonts or other origins, update it.

---

## Cost notes
- Leaderboard queries use only equality filters on `summaries` (no composite indexes). They default to 1440p, return at most 300 docs, and are cached in memory for 5 minutes. CPU/RAM-filtered queries read `hw_summaries` instead (up to 1000 docs before merging).
- The web app uses `firebase/firestore/lite` (REST, no realtime listeners).
- Each submission costs roughly 4–6 reads and 4–6 writes (one `summaries` and one `hw_summaries` doc, two of each when a replacement moves the score).
- Functions use 256 MiB, have `minInstances` 0, and `maxInstances: 5`.

# TODO:
- refactor "layer" to "build
- clicking on a row in the leader board should go to a new "details" page. where we see every benchmark listed with all specs (ram and cpu) sorted by fps. do this simply with query params that indicitae the clicked on params, so we could do a simple db search. unless you could think of a better way to implement. i want a minimal, effiencet way of doing this
- fix recaptia?
- order RAM with 16, 32, 64, 128 FIRST. then the rest
- paginated results
