# Fetch

Upload a photo of something you're looking for, such as a discontinued toy, a vintage piece or a lost item, and Fetch keeps searching the web for listings that look like it. When it finds a close visual match, it emails you.

## How it works

1. **Upload.** A signed-in user uploads a photo and an optional description. The image goes to Supabase Storage, and a row is added to the `uploads` table.
2. **Embed.** The image is sent to a CLIP embedding service (a small API hosted on Hugging Face Spaces), and the resulting vector is saved on the upload.
3. **Search.** [SerpAPI's Google Lens engine](https://serpapi.com/google-lens-api) returns visually similar results from around the web.
4. **Filter.** Each of the top 10 results is embedded with CLIP and compared to the original by cosine similarity. Only results above **0.85** count as matches.
5. **Notify.** New matches are saved to the `matches` table and emailed to the user through SendGrid. Matches the user marked "not a match" are never shown or emailed again.

A Vercel Cron job runs step 3 onward every day at 09:00 UTC for every upload whose status is `active`. Users can also run a search from the upload's page with **Search now**.

## Features

- Email magic-link sign-in (Supabase Auth)
- Upload a photo with an optional description
- Daily automatic search, plus on-demand search
- Reject matches you don't want, and restore them later
- Mark the right one with **This is it!**, which also labels data for measuring accuracy
- Pause or resume searching for each upload
- Email alerts when new matches are found

## Tech stack

| Area | Tool |
| --- | --- |
| Framework | [Next.js](https://nextjs.org) 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4, plus inline styles |
| Auth, database, storage | [Supabase](https://supabase.com) |
| Reverse image search | [SerpAPI](https://serpapi.com) (Google Lens) |
| Image similarity | CLIP embeddings, served from a Hugging Face Space |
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
lib/
  matching.ts               Search, score, save, and email pipeline (server only)
  scoring.ts                Similarity threshold and candidate scoring (pure)
  embedding.ts              CLIP embedding service client, cosine similarity
  lens.ts                   Google Lens search through SerpAPI
  supabase/                 Browser, server, and plain Supabase clients
  sendgrid.ts               Match notification email
scripts/eval/               Accuracy evaluation and speed benchmark (local only)
middleware.ts               Refreshes the Supabase session on each request
vercel.json                 Cron schedule
```

## Running locally

### Prerequisites

- Node.js 20+
- A Supabase project
- API keys for SerpAPI and SendGrid (with a verified sender address)
- A CLIP embedding endpoint that accepts `GET /embed?image_url=...` and returns `{ "embedding": number[] }`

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
  status      text not null default 'active', -- 'active' | 'paused'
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
  unique (upload_id, listing_url)
);
```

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
```

- **Collect** starts with labels from the app: **This is it!** counts as a match, and **not a match** counts as not a match. Add any other upload IDs to collect only those, or pass `--force` to refresh Lens results while keeping your labels.
- **Run** compares Google Lens's own order with CLIP re-ranking (Precision@5, Recall@5, MRR), shows precision and recall for each cutoff from 0.70 to 0.95, and runs everything with and without background removal. Embeddings are cached in `eval/cache/`, so reruns are fast.
- **Bench** embeds each saved search's candidates one at a time and then all at once. It reports average and p95 times, plus a per-stage breakdown (download, background removal, CLIP) from the embedding service.

Comparing with and without background removal needs the embedding service to support `remove_bg=false`. The scripts check for this and stop if it isn't supported.

## Deploying

Deploy to Vercel and add the same environment variables in the project settings. Vercel reads `vercel.json` and schedules `/api/cron`. When `CRON_SECRET` is set, Vercel sends it as a bearer token on cron calls.

## Limitations and ideas

- Each search checks only the top 10 Google Lens results, and every result costs one SerpAPI call plus one embedding call.
- The 0.85 similarity threshold is hard-coded.
- Ideas: let users tune the threshold per upload, add marketplace-specific sources, and run embeddings in batches.
