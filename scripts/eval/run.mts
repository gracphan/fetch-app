// Measure search accuracy on the labeled snapshot in eval/data.
//
//   npm run eval:run
//   --k 5                   cutoff for Precision@K / Recall@K
//   --modes bg_removed,raw,dinov2_bg_removed,dinov2_raw   embedding variants to compare
//   --from 0.70 --to 0.95 --step 0.01   threshold sweep range
//   --text-base raw         CLIP variant the descriptions are compared with
//   --text-weights 0.5,1,2  how much the description counts vs the photo
//   --retry-failed          re-try images that failed to embed last time
//
// It answers:
//   1. Does re-ranking beat Google Lens's own order?          (ranking table)
//   2. What similarity cutoff works best?                     (threshold sweeps)
//   3. Does background removal help?                          (bg_removed vs raw)
//   4. Does DINOv2 separate lookalikes better than CLIP?      (dinov2_* vs CLIP)
//   5. Does the item description help?                        (description table)
//
// Only labeled candidates count. Recall is relative to the matches found among
// each upload's top Lens results: listings Lens never returned can't be counted.

import { parseArgs } from 'node:util'
import { checkEmbeddingService, cosineSimilarity } from '../../lib/embedding'
import { classifyMatch, POSSIBLE_RULE, SIMILARITY_THRESHOLD, STRONG_RULE } from '../../lib/scoring'
import { EmbeddingCache, loadDataset, MODE_OPTIONS, MODES, saveResults, type Mode } from './common'
import {
    bestAtPrecision, evaluateRule, mean, precisionAtK, recallAtK, reciprocalRank, thresholdSweep,
    type OperatingPoint, type ThresholdRow,
} from './metrics'

const { values } = parseArgs({
    options: {
        k: { type: 'string', default: '5' },
        modes: { type: 'string', default: MODES.join(',') },
        from: { type: 'string', default: '0.70' },
        to: { type: 'string', default: '0.95' },
        step: { type: 'string', default: '0.01' },
        'text-base': { type: 'string', default: 'raw' },
        'text-weights': { type: 'string', default: '0.5,1,2' },
        'retry-failed': { type: 'boolean', default: false },
    },
})
const textBase = values['text-base'] as Mode
const textWeights = values['text-weights']!.split(',').map(Number)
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

await checkEmbeddingService()

const caches = new Map<Mode, EmbeddingCache>()
for (const mode of modes) {
    const cache = EmbeddingCache.forMode(mode)
    if (values['retry-failed']) cache.forgetFailures()
    await cache.ensure(dataset.flatMap(u => [u.image_url, ...u.candidates.filter(c => c.label !== null).map(c => c.image)]))
    caches.set(mode, cache)
}

// Compare every method on the same results: those every mode could embed.
// Otherwise an image that fails to download (some shops block it) silently
// sinks to the bottom of CLIP's ranking but keeps its place in Lens's, which
// can make CLIP look better or worse than it is.
const embeddedEverywhere = (url: string) => modes.every(m => caches.get(m)!.get(url) !== null)
let leftOut = 0
const evalSet = dataset.flatMap(upload => {
    const labeledCandidates = upload.candidates.filter(c => c.label !== null)
    if (!embeddedEverywhere(upload.image_url)) {
        console.warn(`  Could not embed the photo for upload ${upload.upload_id}, leaving it out`)
        leftOut += labeledCandidates.length
        return []
    }
    const candidates = labeledCandidates.filter(c => embeddedEverywhere(c.image))
    leftOut += labeledCandidates.length - candidates.length
    return [{ upload, candidates }]
})

// 1. Google Lens order (doesn't depend on embeddings)
const rankings: RankingSummary[] = [
    summarize('Google Lens order', evalSet.map(({ candidates }) =>
        [...candidates].sort((a, b) => a.position - b.position).map(c => c.label === 'match')
    )),
]
const sweeps: Record<string, ThresholdRow[]> = {}

for (const mode of modes) {
    const cache = caches.get(mode)!
    const clipLists: boolean[][] = []
    const scored: { similarity: number; isMatch: boolean }[] = []

    for (const { upload, candidates } of evalSet) {
        const uploadEmbedding = cache.get(upload.image_url)!
        const items = candidates.map(c => ({
            position: c.position,
            isMatch: c.label === 'match',
            similarity: cosineSimilarity(uploadEmbedding, cache.get(c.image)!),
        }))
        clipLists.push([...items].sort((a, b) => b.similarity - a.similarity || a.position - b.position).map(i => i.isMatch))
        scored.push(...items)
    }

    rankings.push(summarize(`Re-rank: ${mode}`, clipLists))
    sweeps[mode] = thresholdSweep(scored, thresholds)
}

// 5. Item descriptions. CLIP puts text and images in the same space, so the
// description can be scored against each listing photo directly. Text-image
// similarities are on a smaller scale than image-image ones (roughly 0.2-0.35),
// so combined = image similarity + weight * text similarity.
// Only uploads with a description count, and every method in this table is
// scored on that same subset.
const textRankings: RankingSummary[] = []
let textUploads = 0
if (!modes.includes(textBase) || MODE_OPTIONS[textBase].model !== 'clip') {
    console.log(`(Skipping descriptions: --text-base must be a CLIP mode included in --modes)\n`)
} else {
    const textCache = EmbeddingCache.forText()
    if (values['retry-failed']) textCache.forgetFailures()
    const description = (s: (typeof evalSet)[number]) => s.upload.description?.trim() ?? ''
    try {
        await textCache.ensure(evalSet.map(description).filter(Boolean))
    } catch (err) {
        console.log(`(Skipping descriptions: ${err instanceof Error ? err.message : err})\n`)
    }
    const withText = evalSet.filter(s => description(s) && textCache.get(description(s)))
    textUploads = withText.length

    const imageCache = caches.get(textBase)!
    // The description can also be added to a DINOv2 photo score (the text is
    // still compared with the listing's CLIP embedding, its own space).
    const dinoMode = (['dinov2_bg_removed', 'dinov2_raw'] as Mode[]).find(m => modes.includes(m))
    const scoredSets = withText.map(s => {
        const uploadImage = imageCache.get(s.upload.image_url)!
        const text = textCache.get(description(s))!
        return s.candidates.map(c => {
            const listingImage = imageCache.get(c.image)!
            return {
                position: c.position,
                isMatch: c.label === 'match',
                image: cosineSimilarity(uploadImage, listingImage),
                text: cosineSimilarity(text, listingImage),
                dino: dinoMode
                    ? cosineSimilarity(caches.get(dinoMode)!.get(s.upload.image_url)!, caches.get(dinoMode)!.get(c.image)!)
                    : 0,
            }
        })
    })
    const rankBy = (score: (i: (typeof scoredSets)[number][number]) => number) =>
        scoredSets.map(items => [...items].sort((a, b) => score(b) - score(a) || a.position - b.position).map(i => i.isMatch))

    textRankings.push(
        summarize('Google Lens order', scoredSets.map(items => [...items].sort((a, b) => a.position - b.position).map(i => i.isMatch))),
        summarize(`Photo only (${textBase})`, rankBy(i => i.image)),
        summarize('Description only', rankBy(i => i.text)),
        ...textWeights.map(w => summarize(`Photo + ${w} x description`, rankBy(i => i.image + w * i.text))),
    )
    if (dinoMode) {
        textRankings.push(
            summarize(`DINOv2 photo only (${dinoMode.replace('dinov2_', '')})`, rankBy(i => i.dino)),
            ...textWeights.map(w => summarize(`DINOv2 + ${w} x description`, rankBy(i => i.dino + w * i.text))),
        )
    }
}

// 6. Combining CLIP and DINOv2. CLIP recognizes the same kind of product
// across photo styles but can't tell close variants apart; DINOv2 rejects
// lookalikes but misses the same item photographed differently. Each
// combination tests whether one model can cover the other's weakness:
//   Average: (CLIP + DINOv2) / 2 above a cutoff. A lookalike must fool both.
//   Both:    CLIP above its cutoff AND DINOv2 above its own.
//   Either:  CLIP above its cutoff OR DINOv2 above its own.
// Scores are on different scales, so every method is compared by the most
// correct results it can show at the same precision.
const PRECISION_TARGETS = [0.85, 0.9, 0.95]
const cutoffs = (from: number, to: number) => {
    const out: number[] = []
    for (let t = from; t <= to + 1e-9; t += 0.01) out.push(Math.round(t * 100) / 100)
    return out
}
const scoredSets = evalSet.map(({ upload, candidates }) =>
    candidates.map(c => ({
        position: c.position,
        isMatch: c.label === 'match',
        score: Object.fromEntries(modes.map(m => {
            const cache = caches.get(m)!
            return [m, cosineSimilarity(cache.get(upload.image_url)!, cache.get(c.image)!)]
        })) as Record<Mode, number>,
    }))
)
const allItems = scoredSets.flat()
type Item = (typeof allItems)[number]
const singleCutoffs = cutoffs(0.3, 0.99)
const sweepRule = (name: string, score: (i: Item) => number) => ({
    name,
    points: singleCutoffs.map(t => evaluateRule(allItems, `> ${t.toFixed(2)}`, i => score(i) > t)),
})

const methods: { name: string; points: OperatingPoint[] }[] = [
    { name: 'No filter (all of Lens top 10)', points: [evaluateRule(allItems, 'show all', () => true)] },
    ...modes.map(m => sweepRule(m, i => i.score[m])),
]
const clipModes = modes.filter(m => MODE_OPTIONS[m].model === 'clip')
const dinoModes = modes.filter(m => MODE_OPTIONS[m].model === 'dinov2')
const pairCutoffs = cutoffs(0.6, 0.99).flatMap(tc => cutoffs(0.3, 0.99).map(td => [tc, td] as const))
for (const c of clipModes) {
    for (const d of dinoModes) {
        const avg = (i: Item) => (i.score[c] + i.score[d]) / 2
        methods.push(sweepRule(`Average ${c} + ${d}`, avg))
        methods.push({
            name: `Both ${c} & ${d}`,
            points: pairCutoffs.map(([tc, td]) =>
                evaluateRule(allItems, `CLIP > ${tc.toFixed(2)} and DINOv2 > ${td.toFixed(2)}`, i => i.score[c] > tc && i.score[d] > td)),
        })
        methods.push({
            name: `Either ${c} | ${d}`,
            points: pairCutoffs.map(([tc, td]) =>
                evaluateRule(allItems, `CLIP > ${tc.toFixed(2)} or DINOv2 > ${td.toFixed(2)}`, i => i.score[c] > tc || i.score[d] > td)),
        })
        rankings.push(summarize(`Average ${c} + ${d}`, scoredSets.map(items =>
            [...items].sort((a, b) => avg(b) - avg(a) || a.position - b.position).map(i => i.isMatch))))
    }
}
const currentSetting = modes.includes('bg_removed')
    ? evaluateRule(allItems, `bg_removed > ${SIMILARITY_THRESHOLD}`, i => i.score.bg_removed > SIMILARITY_THRESHOLD)
    : null
const atTargets = PRECISION_TARGETS.map(target => ({
    target,
    rows: methods
        .map(m => ({ method: m.name, best: bestAtPrecision(m.points, target) }))
        .sort((a, b) => (b.best?.truePositives ?? -1) - (a.best?.truePositives ?? -1) || (a.best?.falsePositives ?? 0) - (b.best?.falsePositives ?? 0)),
}))

const scoredCount = evalSet.reduce((n, s) => n + s.candidates.length, 0)
console.log(
    `Scoring ${scoredCount} labeled results that every method could embed` +
    (leftOut ? ` (left out ${leftOut} whose image failed to load; --retry-failed tries them again)` : '') + '\n'
)

// ---- Report -------------------------------------------------------------

console.log(`Ranking quality (uploads with at least one labeled match: ${rankings[0].uploads})`)
const printRankings = (rows: RankingSummary[]) => {
    console.log(`  ${'Method'.padEnd(28)} P@${K}   R@${K}   MRR`)
    for (const r of rows) console.log(`  ${r.method.padEnd(28)} ${pct(r.precisionAtK)}  ${pct(r.recallAtK)}  ${fmt(r.mrr)}`)
}
printRankings(rankings)

if (textUploads > 0) {
    console.log(`\nUsing item descriptions (${textUploads} uploads with a description; ${textRankings[0].uploads} with a match)`)
    printRankings(textRankings)
}

for (const mode of modes) {
    const rows = sweeps[mode]
    const best = rows.reduce((a, b) => (b.f1 > a.f1 ? b : a), rows[0])
    console.log(`\nThreshold sweep (${mode})`)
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

const positives = allItems.filter(i => i.isMatch).length
console.log(`\nBest setting for each method at a precision target (${allItems.length} results, ${positives} correct)`)
if (currentSetting) {
    console.log(
        `  The app now: CLIP bg_removed > ${SIMILARITY_THRESHOLD} shows ${currentSetting.truePositives} correct, ` +
        `${currentSetting.falsePositives} wrong (${pct(currentSetting.precision).trim()} precision)`
    )
}
console.log('  Rules with two cutoffs (Both, Either) have more room to fit this data; confirm them on new items.')
for (const { target, rows } of atTargets) {
    console.log(`\n  At ${Math.round(target * 100)}%+ precision`)
    console.log(`    ${'Method'.padEnd(44)} right  wrong  recall  setting`)
    for (const { method, best } of rows) {
        console.log(
            `    ${method.padEnd(44)} ` +
            (best
                ? `${String(best.truePositives).padStart(5)}  ${String(best.falsePositives).padStart(5)}  ${pct(best.recall).padStart(6)}  ${best.rule}`
                : '    -      -       -  (never reaches it)')
        )
    }
}

// 7. The app's combined mode, using its own rule (lib/scoring.ts classifyMatch)
// on the settings it runs with: CLIP and DINOv2, both with the background removed.
let appTiers: Record<string, OperatingPoint> | null = null
if (modes.includes('bg_removed') && modes.includes('dinov2_bg_removed')) {
    const tier = (i: Item) => classifyMatch(i.score.bg_removed, i.score.dinov2_bg_removed)
    appTiers = {
        strong: evaluateRule(allItems, 'strong (emailed)', i => tier(i) === 'strong'),
        possible: evaluateRule(allItems, 'possible (app only)', i => tier(i) === 'possible'),
        shown: evaluateRule(allItems, 'shown in the app (either tier)', i => tier(i) !== null),
    }
    console.log(
        `\nThe app's combined mode (strong: CLIP > ${STRONG_RULE.clip} and DINOv2 > ${STRONG_RULE.dinov2}; ` +
        `possible: CLIP > ${POSSIBLE_RULE.clip} or DINOv2 > ${POSSIBLE_RULE.dinov2})`
    )
    console.log(`    ${'Tier'.padEnd(32)} right  wrong  precision  share of all correct`)
    for (const p of Object.values(appTiers)) {
        console.log(
            `    ${p.rule.padEnd(32)} ${String(p.truePositives).padStart(5)}  ${String(p.falsePositives).padStart(5)}` +
            `  ${pct(p.precision).padStart(9)}  ${pct(p.recall).padStart(6)}`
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
    text_rankings: textRankings,
    current_setting: currentSetting,
    best_at_precision: atTargets,
    app_tiers: appTiers,
    sweeps,
    scored_results: scoredCount,
    left_out: leftOut,
})
console.log(`\nSaved ${path}`)
