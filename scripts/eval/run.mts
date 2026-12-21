// Measure search accuracy on the labeled snapshot in eval/data.
//
//   npm run eval:run
//   --k 5                   cutoff for Precision@K / Recall@K
//   --modes bg_removed,raw  embedding variants to compare
//   --from 0.70 --to 0.95 --step 0.01   threshold sweep range
//   --retry-failed          re-try images that failed to embed last time
//
// It answers three questions:
//   1. Does CLIP re-ranking beat Google Lens's own order?   (ranking table)
//   2. What similarity cutoff works best?                     (threshold sweep)
//   3. Does background removal help?                          (bg_removed vs raw)
//
// Only labeled candidates count. Recall is relative to the matches found among
// each upload's top Lens results: listings Lens never returned can't be counted.

import { parseArgs } from 'node:util'
import { checkEmbeddingService, cosineSimilarity } from '../../lib/embedding'
import { SIMILARITY_THRESHOLD } from '../../lib/scoring'
import { EmbeddingCache, loadDataset, MODES, saveResults, type Mode } from './common'
import { mean, precisionAtK, recallAtK, reciprocalRank, thresholdSweep, type ThresholdRow } from './metrics'

const { values } = parseArgs({
    options: {
        k: { type: 'string', default: '5' },
        modes: { type: 'string', default: MODES.join(',') },
        from: { type: 'string', default: '0.70' },
        to: { type: 'string', default: '0.95' },
        step: { type: 'string', default: '0.01' },
        'retry-failed': { type: 'boolean', default: false },
    },
})
const K = Number(values.k)
const modes = values.modes!.split(',') as Mode[]
for (const m of modes) if (!MODES.includes(m)) throw new Error(`Unknown mode "${m}". Use: ${MODES.join(', ')}`)

const thresholds: number[] = []
for (let t = Number(values.from); t <= Number(values.to) + 1e-9; t += Number(values.step)) {
    thresholds.push(Math.round(t * 1000) / 1000)
}

const dataset = loadDataset()
if (dataset.length === 0) throw new Error('No data in eval/data. Run npm run eval:collect first.')

const all = dataset.flatMap(u => u.candidates)
const labeled = all.filter(c => c.label !== null)
console.log(
    `Dataset: ${dataset.length} uploads, ${labeled.length}/${all.length} candidates labeled ` +
    `(${labeled.filter(c => c.label === 'match').length} match, ${labeled.filter(c => c.label === 'not_match').length} not a match)\n`
)
if (labeled.length === 0) throw new Error('Nothing labeled yet. Run npm run eval:label first.')

const pct = (x: number) => (Number.isNaN(x) ? '   -' : `${(x * 100).toFixed(0).padStart(3)}%`)
const fmt = (x: number) => (Number.isNaN(x) ? '   -' : x.toFixed(2).padStart(4))

interface RankingSummary { method: string; uploads: number; precisionAtK: number; recallAtK: number; mrr: number }

function summarize(method: string, rankedLists: boolean[][]): RankingSummary {
    // Uploads with no labeled match have nothing to find; leave them out.
    const lists = rankedLists.filter(r => r.includes(true))
    return {
        method,
        uploads: lists.length,
        precisionAtK: mean(lists.map(r => precisionAtK(r, K))),
        recallAtK: mean(lists.map(r => recallAtK(r, K))),
        mrr: mean(lists.map(reciprocalRank)),
    }
}

// 1. Google Lens order (doesn't depend on embeddings)
const lensLists = dataset.map(u =>
    u.candidates
        .filter(c => c.label !== null)
        .sort((a, b) => a.position - b.position)
        .map(c => c.label === 'match')
)
const rankings: RankingSummary[] = [summarize('Google Lens order', lensLists)]
const sweeps: Record<string, ThresholdRow[]> = {}
const embedFailures: Record<string, number> = {}

await checkEmbeddingService()

for (const mode of modes) {
    const cache = new EmbeddingCache(mode)
    if (values['retry-failed']) cache.forgetFailures()
    const urls = dataset.flatMap(u => [u.image_url, ...u.candidates.filter(c => c.label !== null).map(c => c.image)])
    await cache.ensure(urls)

    const clipLists: boolean[][] = []
    const scored: { similarity: number; isMatch: boolean }[] = []
    let failures = 0

    for (const upload of dataset) {
        const uploadEmbedding = cache.get(upload.image_url)
        const items = upload.candidates
            .filter(c => c.label !== null)
            .map(c => {
                const emb = cache.get(c.image)
                if (!emb) failures++
                return {
                    position: c.position,
                    isMatch: c.label === 'match',
                    similarity: uploadEmbedding && emb ? cosineSimilarity(uploadEmbedding, emb) : null,
                }
            })
        if (!uploadEmbedding) {
            console.warn(`  ${mode}: could not embed the photo for upload ${upload.upload_id}, skipping it`)
            continue
        }
        // Rank by similarity. Images that failed to embed go last, in Lens order,
        // which is also what the app does (it drops them).
        clipLists.push(
            [...items]
                .sort((a, b) => (b.similarity ?? -Infinity) - (a.similarity ?? -Infinity) || a.position - b.position)
                .map(i => i.isMatch)
        )
        for (const i of items) if (i.similarity !== null) scored.push({ similarity: i.similarity, isMatch: i.isMatch })
    }

    embedFailures[mode] = failures
    rankings.push(summarize(`CLIP re-rank (${mode})`, clipLists))
    sweeps[mode] = thresholdSweep(scored, thresholds)
}

// ---- Report -------------------------------------------------------------

console.log(`Ranking quality (uploads with at least one labeled match: ${rankings[0].uploads})`)
console.log(`  ${'Method'.padEnd(26)} P@${K}   R@${K}   MRR`)
for (const r of rankings) {
    console.log(`  ${r.method.padEnd(26)} ${pct(r.precisionAtK)}  ${pct(r.recallAtK)}  ${fmt(r.mrr)}`)
}

for (const mode of modes) {
    const rows = sweeps[mode]
    const best = rows.reduce((a, b) => (b.f1 > a.f1 ? b : a), rows[0])
    console.log(`\nThreshold sweep (${mode})${embedFailures[mode] ? `, ${embedFailures[mode]} image(s) failed to embed and are left out` : ''}`)
    console.log('  cutoff  shown  right  wrong  precision  recall    F1')
    for (const row of rows) {
        const marks = [
            Math.abs(row.threshold - SIMILARITY_THRESHOLD) < 1e-9 ? 'current' : '',
            row === best ? 'best F1' : '',
        ].filter(Boolean).join(', ')
        console.log(
            `  ${row.threshold.toFixed(2).padStart(6)}  ${String(row.kept).padStart(5)}  ${String(row.truePositives).padStart(5)}  ` +
            `${String(row.falsePositives).padStart(5)}  ${pct(row.precision).padStart(9)}  ${pct(row.recall).padStart(6)}  ${fmt(row.f1)}` +
            (marks ? `  ← ${marks}` : '')
        )
    }
}

const path = saveResults('accuracy', {
    run_at: new Date().toISOString(),
    k: K,
    dataset: {
        uploads: dataset.length,
        candidates: all.length,
        labeled: labeled.length,
        matches: labeled.filter(c => c.label === 'match').length,
    },
    rankings,
    sweeps,
    embed_failures: embedFailures,
})
console.log(`\nSaved ${path}`)
