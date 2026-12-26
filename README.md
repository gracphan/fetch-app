# Fetch

Upload a photo of something you're looking for, such as a discontinued toy, a vintage piece or a lost item, and Fetch keeps searching the web for listings that look like it. When it finds a close visual match, it emails you.

## How it works

1. **Upload.** A signed-in user uploads a photo and an optional description. The image goes to Supabase Storage, and a row is added to the `uploads` table.
2. **Embed.** The image is sent to a CLIP embedding service (a small API hosted on Hugging Face Spaces), and the resulting vector is saved on the upload.
3. **Search.** [SerpAPI's Google Lens engine](https://serpapi.com/google-lens-api) returns visually similar results from around the web.
4. **Filter.** Each of the top 10 results is embedded and compared to the original by cosine similarity. There are two matching modes, set with `MATCHING_MODE`:
   - **`clip`** (default): CLIP alone. Results above **0.85** are matches.
   - **`combined`**: CLIP and DINOv2 together, in two tiers. A result is a **match** when both models agree (CLIP > 0.82 and DINOv2 > 0.73). It's a **possible match** when only one of them is fairly sure (CLIP > 0.85 or DINOv2 > 0.70). On the labeled eval set, matches were 96% correct (91 right, 4 wrong). CLIP alone at 0.85 was 84% correct (105 right, 20 wrong).
5. **Notify.** New matches are saved to the `matches` table and emailed to the user through SendGrid. Possible matches are saved and shown in the app, but not emailed. Matches the user dismissed are never shown or emailed again. If an email fails to send, its matches are included in the next search's email.

A Vercel Cron job runs step 3 onward every day at 09:00 UTC for every upload whose status is `active`. Users can also run a search from the upload's page with **Search now**, and a new upload runs its first search right away.

Listing embeddings are cached in Supabase (`listing_embeddings`), so a listing seen on an earlier day isn't embedded again. In combined mode, one request to the embedding service returns both models' embeddings, so the slow background-removal step runs once per image.

## Features

- Email magic-link sign-in (Supabase Auth)
- Upload a photo with an optional description
- Daily automatic search, plus on-demand search
- Matches and possible matches in separate sections (combined mode)
- Dismiss matches you don't want, and restore them later
- Mark the right one with **This is it!**, which also labels data for measuring accuracy
- Pause or resume searching for each upload
- Email alerts when new matches are found

## Tech stack

| Area | Tool |
| --- | --- |
| Framework | [Next.js](https://nextjs.org) 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Auth, database, storage | [Supabase](https://supabase.com) |
| Reverse image search | [SerpAPI](https://serpapi.com) (Google Lens) |
| Image similarity | CLIP and DINOv2 embeddings, with background removal (rembg), served from a Hugging Face Space |
| Email | [SendGrid](https://sendgrid.com) |
| Hosting and cron | [Vercel](https://vercel.com) |

## Project structure

```
app/
  page.tsx                  Upload form (home)
  login/                    Magic-link sign-in
  auth/callback/            Supabase auth code exchange
  uploads/                  List of the user's uploads
  uploads/[id]/             One upload, its matches, and its controls
  test-match/               Dev page for triggering a match check by ID
  api/check-matches/        POST: search for matches for one upload
  api/cron/                 GET: daily job that checks all active uploads
  _components/              Shared UI: header, match card, small pieces
lib/
  matching.ts               Search, score, save, and email pipeline; matching mode (server only)
  scoring.ts                Thresholds, match tiers, and candidate scoring (pure)
  cachedScoring.ts          Scoring with the listing-embedding cache
  embeddingStore.ts         Listing-embedding cache in Supabase (server only)
  searchStores.ts           Picks the caches for the matching mode (server only)
  embedding.ts              Embedding service client, cosine similarity
  lens.ts                   Google Lens search through SerpAPI
  supabase/                 Browser, server, and plain Supabase clients
  sendgrid.ts               Match notification email
scripts/eval/               Accuracy evaluation and speed benchmark (local only)
scripts/reembed-uploads.mts Adds DINOv2 embeddings to older uploads
middleware.ts               Refreshes the Supabase session on each request
vercel.json                 Cron schedule
```

## Running locally

### Prerequisites

- Node.js 20+
- A Supabase project
- API keys for SerpAPI and SendGrid (with a verified sender address)
- An embedding service (the Hugging Face Space) with:
  - `GET /embed?image_url=...&model=clip|dinov2&remove_bg=true|false` returning `{ "embedding": number[] }`
  - `GET /embed_both?image_url=...` returning `{ "clip": number[], "dinov2": number[] }` (combined mode)
  - `GET /embed_text?text=...` (eval only)

### 1. Install

```bash
git clone <this-repo>
cd fetch-app
npm install
```

### 2. Environment variables

Create `.env.local` in the project root:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...      # server only, used by the cron job
SERPAPI_KEY=...
SENDGRID_API_KEY=...
SENDGRID_FROM_EMAIL=you@example.com
CRON_SECRET=...                    # any long random string
MATCHING_MODE=combined             # optional: 'clip' (default) or 'combined'
```

`.env*` files are already git-ignored. Never commit the service role key: it bypasses row-level security.

### 3. Supabase setup

**Storage:** create a **public** bucket named `uploads`.

**Tables:** these are the columns the app uses. Adjust types as needed.

```sql
create table uploads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users not null,
  email       text not null,
  description text,
  image_url   text not null,
  embedding   jsonb,                       -- CLIP vector
  dino_embedding jsonb,                    -- DINOv2 vector (combined mode)
  status      text not null default 'active', -- 'active' | 'paused'
  last_checked_at timestamptz,             -- last search ("Checked this morning")
  last_viewed_at  timestamptz,             -- user last opened it (for "2 new")
  created_at  timestamptz not null default now()
);

create table matches (
  id          uuid primary key default gen_random_uuid(),
  upload_id   uuid references uploads on delete cascade not null,
  listing_url text not null,
  title       text,
  image_url   text,
  similarity  float8,
  source      text,
  rejected    boolean not null default false,
  confirmed   boolean not null default false,  -- user said "This is it!"
  tier        text not null default 'strong',  -- 'strong' (emailed) | 'possible' (app only)
  dino_similarity float8,                      -- combined mode
  created_at  timestamptz not null default now(),
  emailed_at  timestamptz,                     -- null until emailed; unsent ones are retried
  unique (upload_id, listing_url)
);
```

**Upgrading an existing database to combined mode:** add the new columns, then fill in DINOv2 embeddings for older uploads. Uploads without one are matched with CLIP alone.

```sql
alter table uploads add column if not exists dino_embedding jsonb;
alter table matches add column if not exists tier text not null default 'strong';
alter table matches add column if not exists dino_similarity float8;
```

**Upgrading for "Checked this morning" and "2 new":** the app works without these columns and fills them in once they exist.

```sql
alter table uploads add column if not exists last_checked_at timestamptz;
alter table uploads add column if not exists last_viewed_at timestamptz;
alter table matches add column if not exists created_at timestamptz not null default now();
```

**Upgrading for email retries:** a match whose email fails is retried on the next search once `matches.emailed_at` exists. Deploy the new code first, then run this. The temporary default marks all existing matches as already emailed; without it, users would be emailed all their old matches again.

```sql
begin;
alter table matches add column if not exists emailed_at timestamptz default now();
alter table matches alter column emailed_at drop default;
commit;
```

**DINOv2 embeddings for older uploads** (combined mode):

```bash
npm run reembed -- --dry-run   # list the uploads that need it
npm run reembed                # add their DINOv2 embeddings
```

**Listing embedding cache:** the daily job reuses embeddings of listings it has already seen. Only the server reads and writes this table, so it has RLS on and no policies:

```sql
create table listing_embeddings (
  image_url    text not null,
  variant      text not null,               -- how it was embedded, e.g. 'clip:bg'
  embedding    real[] not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  primary key (image_url, variant)
);
alter table listing_embeddings enable row level security;
```

Entries no search has used for 30 days are deleted by the daily job.

**Row-level security:** the browser talks to Supabase directly with the anon key, so turn on RLS for both tables and limit every operation to the owner:

```sql
alter table uploads enable row level security;
alter table matches enable row level security;

create policy "own uploads" on uploads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own matches" on matches
  for all using (
    exists (select 1 from uploads u where u.id = upload_id and u.user_id = auth.uid())
  );
```

**Auth:** turn on the Email provider, and add `http://localhost:3000/auth/callback` (and your production URL) to the redirect URLs.

### 4. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To trigger the daily job by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron
```

## Tests

```bash
npm test            # unit tests (Vitest)
npm run typecheck
npm run lint
```

GitHub Actions runs all three on every push and pull request (`.github/workflows/ci.yml`). The tests cover the matching pipeline, the similarity and threshold logic, the embedding client, email escaping, the API routes' auth checks, and the eval metrics. They mock Supabase, SerpAPI, SendGrid and the embedding service, so they need no keys or network.

## Measuring search quality

The scripts in `scripts/eval/` measure how well matching works, using the same scoring code as the app. They save data in `eval/`, which is git-ignored because it contains users' photos and listing links.

```bash
npm run eval:collect   # save each upload's top 10 Google Lens results (the only step that uses SerpAPI)
npm run eval:label     # label them "same item" / "not it" at http://localhost:4000
npm run eval:run       # accuracy report
npm run eval:bench     # one-at-a-time vs concurrent scoring speed
npm run eval:bench-daily   # daily job's scoring time with and without the embedding cache
```

`eval:run` compares four embedding variants by default: CLIP and DINOv2, each with and without background removal (`--modes` picks a subset). For uploads that have a description, it also ranks listings by how well their photo matches the description (CLIP text-to-image), alone and combined with the photo score.

- **Collect** starts with labels from the app: **This is it!** counts as a match, and **not a match** counts as not a match. Add any other upload IDs to collect only those, or pass `--force` to refresh Lens results while keeping your labels.
- **Run** compares Google Lens's own order with CLIP re-ranking (Precision@5, Recall@5, MRR), shows precision and recall for each cutoff from 0.70 to 0.95, and runs everything with and without background removal. Embeddings are cached in `eval/cache/`, so reruns are fast.
- **Bench** embeds each saved search's candidates one at a time and then all at once. It reports average and p95 times, plus a per-stage breakdown (download, background removal, CLIP) from the embedding service.

`eval:run` also compares ways of combining CLIP and DINOv2: averaging their scores, requiring both to agree, or accepting either. For each, it finds the setting that shows the most correct results at 85%, 90% and 95% precision. It ends with how the app's own two-tier rule (`classifyMatch` in `lib/scoring.ts`) does on the labeled set.

Comparing with and without background removal needs the embedding service to support `remove_bg=false`. The scripts check for this and stop if it isn't supported.

## Deploying

Deploy to Vercel and add the same environment variables in the project settings. Vercel reads `vercel.json` and schedules `/api/cron`. When `CRON_SECRET` is set, Vercel sends it as a bearer token on cron calls.

## Limitations and ideas

- Each search checks only the top 10 Google Lens results, and every result costs one SerpAPI call plus one embedding call.
- The thresholds are hard-coded, and the combined-mode cutoffs were tuned on the same 174 labeled results they were measured on. They should be confirmed on newly labeled items.
- Ideas: let users tune the threshold per upload, add marketplace-specific sources, and run embeddings in batches.
