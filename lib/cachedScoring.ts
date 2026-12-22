// Scores a search's candidates, reusing cached listing embeddings when a
// store is given. Shared by the app (checkUpload) and the daily-job benchmark,
// so the benchmark times exactly what production runs.

import { APP_EMBED_OPTIONS, getBothEmbeddings, getEmbedding, type BothEmbeddings, type EmbedOptions } from './embedding'
import type { EmbeddingStore } from './embeddingStore'
import { MAX_CANDIDATES, scoreCandidates, scoreCandidatesCombined, type LensResult, type ScoredMatch } from './scoring'

export interface CachedScoringResult {
    found: ScoredMatch[]
    cache: { hits: number; misses: number }
}

// Cache problems are logged and never fail the search: it falls back to embedding.
export async function scoreWithCache(
    uploadEmbedding: number[],
    candidates: LensResult[],
    store?: EmbeddingStore,
    embedOptions: EmbedOptions = APP_EMBED_OPTIONS
): Promise<CachedScoringResult> {
    const imageUrls = candidates.slice(0, MAX_CANDIDATES).flatMap(c => (c.image ? [c.image] : []))

    let cached = new Map<string, number[]>()
    if (store) {
        try {
            cached = await store.getMany(imageUrls)
        } catch (err) {
            console.error('Embedding cache read failed', err)
        }
    }

    const fresh = new Map<string, number[]>()
    const found = await scoreCandidates(uploadEmbedding, candidates, async imageUrl => {
        const hit = cached.get(imageUrl)
        if (hit) return hit
        const embedding = await getEmbedding(imageUrl, embedOptions)
        fresh.set(imageUrl, embedding)
        return embedding
    })

    if (store) {
        try {
            await Promise.all([store.saveMany([...fresh]), store.touch([...cached.keys()])])
        } catch (err) {
            console.error('Embedding cache write failed', err)
        }
    }

    return { found, cache: { hits: cached.size, misses: fresh.size } }
}

export interface CombinedStores {
    clip: EmbeddingStore
    dinov2: EmbeddingStore
}

async function readCache(store: EmbeddingStore | undefined, urls: string[]): Promise<Map<string, number[]>> {
    if (!store) return new Map()
    try {
        return await store.getMany(urls)
    } catch (err) {
        console.error('Embedding cache read failed', err)
        return new Map()
    }
}

// Combined mode. A listing counts as a cache hit only if both models'
// embeddings are cached; otherwise one request to the Space makes both, so
// background removal still runs once per new listing.
export async function scoreCombinedWithCache(
    upload: BothEmbeddings,
    candidates: LensResult[],
    stores?: CombinedStores
): Promise<CachedScoringResult> {
    const imageUrls = candidates.slice(0, MAX_CANDIDATES).flatMap(c => (c.image ? [c.image] : []))
    const [clipCached, dinoCached] = await Promise.all([
        readCache(stores?.clip, imageUrls),
        readCache(stores?.dinov2, imageUrls),
    ])

    const hits = new Set<string>()
    const fresh = new Map<string, BothEmbeddings>()
    const found = await scoreCandidatesCombined(upload, candidates, async imageUrl => {
        const clip = clipCached.get(imageUrl)
        const dinov2 = dinoCached.get(imageUrl)
        if (clip && dinov2) {
            hits.add(imageUrl)
            return { clip, dinov2 }
        }
        const both = await getBothEmbeddings(imageUrl, APP_EMBED_OPTIONS.removeBackground !== false)
        fresh.set(imageUrl, both)
        return both
    })

    if (stores) {
        try {
            const entries = [...fresh]
            await Promise.all([
                stores.clip.saveMany(entries.map(([url, e]) => [url, e.clip])),
                stores.dinov2.saveMany(entries.map(([url, e]) => [url, e.dinov2])),
                stores.clip.touch([...hits]),
                stores.dinov2.touch([...hits]),
            ])
        } catch (err) {
            console.error('Embedding cache write failed', err)
        }
    }

    return { found, cache: { hits: hits.size, misses: fresh.size } }
}
