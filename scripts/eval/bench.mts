// Benchmark the scoring stage: embedding a search's candidates one at a time
// vs all at once (what the app does). Uses the image URLs saved in eval/data,
// so it spends no SerpAPI credits. It always calls the embedding service
// (no cache), since the time is what's being measured.
//
//   npm run eval:bench
//   --uploads 5          how many collected uploads to use as test searches
//   --runs 3             repeats per search and strategy
//   --mode bg_removed    or raw, to measure what background removal costs
//
// The two strategies take turns on each search, so a slow moment on the
// Space doesn't land on just one of them.

import { parseArgs } from 'node:util'
import { checkEmbeddingService, getEmbeddingDetailed, type EmbedTimings } from '../../lib/embedding'
import { MAX_CANDIDATES } from '../../lib/scoring'
import { loadDataset, MODE_OPTIONS, MODES, saveResults, type Mode } from './common'
import { mean, percentile } from './metrics'

const { values } = parseArgs({
    options: {
        uploads: { type: 'string', default: '5' },
        runs: { type: 'string', default: '3' },
        mode: { type: 'string', default: 'bg_removed' },
    },
})
const mode = values.mode as Mode
if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Use: ${MODES.join(', ')}`)
const embedOptions = MODE_OPTIONS[mode]

const searches = loadDataset()
    .slice(0, Number(values.uploads))
    .map(u => u.candidates.slice(0, MAX_CANDIDATES).map(c => c.image))
    .filter(urls => urls.length > 0)
if (searches.length === 0) throw new Error('No data in eval/data. Run npm run eval:collect first.')

type Strategy = 'sequential' | 'concurrent'
const stats: Record<Strategy, { searchMs: number[]; candidateMs: number[]; failures: number; stages: EmbedTimings[] }> = {
    sequential: { searchMs: [], candidateMs: [], failures: 0, stages: [] },
    concurrent: { searchMs: [], candidateMs: [], failures: 0, stages: [] },
}

async function timedEmbed(strategy: Strategy, url: string) {
    const start = performance.now()
    try {
        const { timingsMs } = await getEmbeddingDetailed(url, embedOptions)
        if (timingsMs) stats[strategy].stages.push(timingsMs)
    } catch {
        stats[strategy].failures++
    }
    stats[strategy].candidateMs.push(performance.now() - start)
}

async function runSearch(strategy: Strategy, urls: string[]) {
    const start = performance.now()
    if (strategy === 'sequential') {
        for (const url of urls) await timedEmbed(strategy, url)
    } else {
        await Promise.all(urls.map(url => timedEmbed(strategy, url)))
    }
    stats[strategy].searchMs.push(performance.now() - start)
}

await checkEmbeddingService()
// Warm-up: the first call after the Space wakes up is much slower.
await getEmbeddingDetailed(searches[0][0], embedOptions).catch(() => {})

const total = searches.length * Number(values.runs)
let done = 0
for (let run = 0; run < Number(values.runs); run++) {
    for (const urls of searches) {
        const order: Strategy[] = done % 2 === 0 ? ['sequential', 'concurrent'] : ['concurrent', 'sequential']
        for (const strategy of order) await runSearch(strategy, urls)
        done++
        process.stdout.write(`  ${done}/${total} searches\r`)
    }
}
process.stdout.write('\n\n')

const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`.padStart(6)
const summary = (['sequential', 'concurrent'] as Strategy[]).map(strategy => {
    const st = stats[strategy]
    const stageAvg = (key: keyof EmbedTimings) => mean(st.stages.map(t => t[key] ?? NaN).filter(x => !Number.isNaN(x)))
    return {
        strategy,
        searches: st.searchMs.length,
        search_avg_ms: mean(st.searchMs),
        search_p50_ms: percentile(st.searchMs, 50),
        search_p95_ms: percentile(st.searchMs, 95),
        candidate_avg_ms: mean(st.candidateMs),
        candidate_p95_ms: percentile(st.candidateMs, 95),
        failures: st.failures,
        // Reported by the updated embedding service; measured on the server.
        server_stage_avg_ms: st.stages.length
            ? {
                download: stageAvg('download'),
                remove_bg: stageAvg('remove_bg'),
                // Older service versions call the model step "clip".
                model: st.stages.some(t => t.model !== undefined) ? stageAvg('model') : stageAvg('clip'),
            }
            : null,
    }
})

console.log(`Mode: ${mode}, ${searches.length} searches x ${values.runs} runs, up to ${MAX_CANDIDATES} candidates each`)
console.log('  strategy     search avg   p50    p95   per-image avg   p95   failed')
for (const r of summary) {
    console.log(
        `  ${r.strategy.padEnd(11)}  ${s(r.search_avg_ms)}    ${s(r.search_p50_ms)} ${s(r.search_p95_ms)}     ` +
        `${s(r.candidate_avg_ms)}     ${s(r.candidate_p95_ms)}   ${r.failures}`
    )
}
const speedup = summary[0].search_avg_ms / summary[1].search_avg_ms
console.log(`\nConcurrent searches were ${speedup.toFixed(1)}x faster on average.`)

const stages = summary[0].server_stage_avg_ms
if (stages) {
    console.log(
        `Server time per image (sequential): download ${Math.round(stages.download)}ms, ` +
        `background removal ${Math.round(stages.remove_bg)}ms, ${embedOptions.model} model ${Math.round(stages.model)}ms`
    )
} else {
    console.log('(Deploy the updated embedding service to see a per-stage breakdown.)')
}

const path = saveResults('bench', { run_at: new Date().toISOString(), mode, runs: Number(values.runs), summary, speedup })
console.log(`Saved ${path}`)
