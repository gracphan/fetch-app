// Time the daily job's scoring step with and without the listing-embedding
// cache, using the exact code the app runs (lib/cachedScoring.ts).
//
//   npm run eval:bench-daily
//   --uploads 10        how many saved searches to run (each = one active upload)
//   --mode bg_removed   embedding settings (bg_removed is what the app uses now)
//
// Three passes over the same saved Google Lens results (no SerpAPI credits):
//   1. No cache          what the daily job did before
//   2. Cache, first run  everything is new: embed + write to the cache
//   3. Cache, next run   every listing seen before: read from the cache
// A real day falls between 2 and 3, depending on how many listings are new;
// the daily job now reports its real hit rate (cache.hits / cache.misses).
//
// It uses the real listing_embeddings table under a throwaway variant name,
// so it starts empty and never touches the app's cache, and deletes its rows
// at the end.

import { parseArgs } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { scoreWithCache } from '../../lib/cachedScoring'
import { checkEmbeddingService, getEmbedding } from '../../lib/embedding'
import { supabaseEmbeddingStore, type EmbeddingStore } from '../../lib/embeddingStore'
import { loadDataset, MODE_OPTIONS, MODES, saveResults, type Mode } from './common'
import { mean } from './metrics'

const { values } = parseArgs({
    options: {
        uploads: { type: 'string', default: '10' },
        mode: { type: 'string', default: 'bg_removed' },
    },
})
const mode = values.mode as Mode
if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Use: ${MODES.join(', ')}`)
const embedOptions = MODE_OPTIONS[mode]

for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!process.env[name]) throw new Error(`${name} is not set. Is it in .env.local?`)
}
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
const variant = `bench-${Date.now()}`
const store = supabaseEmbeddingStore(admin, variant)

// Fail early if the cache table hasn't been created yet.
const { error: tableError } = await admin.from('listing_embeddings').select('image_url').limit(1)
if (tableError) throw new Error(`Can't read listing_embeddings (${tableError.message}). Create the table first: see README.`)

await checkEmbeddingService()

const searches: { uploadEmbedding: number[]; candidates: { title: string; link: string; image: string }[] }[] = []
console.log('Embedding the uploaded photos (not timed)...')
for (const upload of loadDataset().slice(0, Number(values.uploads))) {
    try {
        searches.push({ uploadEmbedding: await getEmbedding(upload.image_url, embedOptions), candidates: upload.candidates })
    } catch {
        console.warn(`  Skipping upload ${upload.upload_id}: its photo failed to embed`)
    }
}
if (searches.length === 0) throw new Error('No usable data in eval/data. Run npm run eval:collect first.')

interface PassResult { name: string; totalMs: number; perSearchMs: number[]; hits: number; misses: number }

async function pass(name: string, cache?: EmbeddingStore): Promise<PassResult> {
    const result: PassResult = { name, totalMs: 0, perSearchMs: [], hits: 0, misses: 0 }
    // Uploads one after another, like the daily job.
    for (const [i, s] of searches.entries()) {
        process.stdout.write(`  ${name}: ${i + 1}/${searches.length}\r`)
        const start = performance.now()
        const { cache: c } = await scoreWithCache(s.uploadEmbedding, s.candidates, cache, embedOptions)
        const ms = performance.now() - start
        result.perSearchMs.push(ms)
        result.totalMs += ms
        result.hits += c.hits
        result.misses += c.misses
    }
    process.stdout.write('\n')
    return result
}

let results: PassResult[]
try {
    // Warm-up: the first call after the Space wakes up is much slower.
    await getEmbedding(searches[0].candidates[0]?.image ?? '', embedOptions).catch(() => {})
    results = [
        await pass('No cache'),
        await pass('Cache, first run', store),
        await pass('Cache, next run', store),
    ]
} finally {
    const { error } = await admin.from('listing_embeddings').delete().eq('variant', variant)
    if (error) console.warn(`Could not clean up benchmark rows (variant ${variant}): ${error.message}`)
}

const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`.padStart(7)
console.log(`\nMode: ${mode}, ${searches.length} searches (one per active upload), scoring step only`)
console.log('  pass                total   per search   cached   embedded')
for (const r of results) {
    console.log(
        `  ${r.name.padEnd(18)} ${s(r.totalMs)}   ${s(mean(r.perSearchMs))}    ` +
        `${String(r.hits).padStart(5)}   ${String(r.misses).padStart(8)}`
    )
}
const [before, , warm] = results
console.log(`\nWith every listing cached, the scoring step was ${(before.totalMs / warm.totalMs).toFixed(0)}x faster.`)
console.log('(Not included: the Google Lens call per upload, which takes the same time either way.)')

const path = saveResults('bench-daily', {
    run_at: new Date().toISOString(),
    mode,
    searches: searches.length,
    passes: results.map(r => ({ ...r, avg_per_search_ms: mean(r.perSearchMs) })),
})
console.log(`Saved ${path}`)
