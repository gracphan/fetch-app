// Pure scoring logic, shared by the app and the eval scripts. Keep this free
// of server-only imports (Supabase, SendGrid) so it stays easy to test.

import { APP_EMBED_OPTIONS, cosineSimilarity, getEmbedding } from './embedding'

export const SIMILARITY_THRESHOLD = 0.85
export const MAX_CANDIDATES = 10

// One entry from SerpAPI's Google Lens `visual_matches`.
export interface LensResult {
    position?: number
    title?: string
    link?: string
    image?: string
}

// Combined mode (CLIP + DINOv2, both with the background removed).
// From the labeled eval set (scripts/eval):
//   strong:   both models agree. ~95% precision; these are emailed.
//   possible: either model alone is fairly sure. Shown in the app, not emailed.
// The cutoffs were tuned on the same data they were measured on, so check
// them on newly labeled items before trusting them further.
export const STRONG_RULE = { clip: 0.82, dinov2: 0.73 }
export const POSSIBLE_RULE = { clip: SIMILARITY_THRESHOLD, dinov2: 0.7 }

export type MatchTier = 'strong' | 'possible'

// Which tier a listing falls in, or null to hide it. Without a DINOv2 score
// (an upload made before combined mode), it falls back to the CLIP-only rule.
export function classifyMatch(clip: number, dinov2: number | null): MatchTier | null {
    if (dinov2 === null) return clip > SIMILARITY_THRESHOLD ? 'strong' : null
    if (clip > STRONG_RULE.clip && dinov2 > STRONG_RULE.dinov2) return 'strong'
    if (clip > POSSIBLE_RULE.clip || dinov2 > POSSIBLE_RULE.dinov2) return 'possible'
    return null
}

export interface ScoredMatch {
    title: string
    listing_url: string
    image_url: string
    similarity: number
    source: string
    // Set only in combined mode.
    dino_similarity?: number | null
    tier?: MatchTier
}

export function parseEmbedding(value: number[] | string | null | undefined): number[] {
    if (value == null) throw new Error('Upload has no embedding yet')
    // pgvector columns come back from PostgREST as a string like "[0.1,0.2,...]"
    return typeof value === 'string' ? JSON.parse(value) : value
}

export function sourceOf(link: string): string {
    try {
        return new URL(link).hostname.replace(/^www\./, '')
    } catch {
        return 'unknown'
    }
}

// Embeds the top candidates concurrently and keeps those above the threshold.
// A candidate that fails to load is skipped rather than failing the search.
export async function scoreCandidates(
    uploadEmbedding: number[],
    candidates: LensResult[],
    embed: (imageUrl: string) => Promise<number[]> = url => getEmbedding(url, APP_EMBED_OPTIONS),
    threshold: number = SIMILARITY_THRESHOLD
): Promise<ScoredMatch[]> {
    const scored = await Promise.all(
        candidates.slice(0, MAX_CANDIDATES).map(async (c): Promise<ScoredMatch | null> => {
            if (!c.link || !c.image) return null
            try {
                const similarity = cosineSimilarity(uploadEmbedding, await embed(c.image))
                if (similarity <= threshold) return null
                return {
                    title: c.title ?? '',
                    listing_url: c.link,
                    image_url: c.image,
                    similarity,
                    source: sourceOf(c.link),
                }
            } catch {
                return null
            }
        })
    )
    return scored.filter((m): m is ScoredMatch => m !== null)
}

// Combined mode: scores each candidate with both models and keeps those
// classifyMatch puts in a tier. `embedBoth` returns a listing's two embeddings.
export async function scoreCandidatesCombined(
    upload: { clip: number[]; dinov2: number[] },
    candidates: LensResult[],
    embedBoth: (imageUrl: string) => Promise<{ clip: number[]; dinov2: number[] }>
): Promise<ScoredMatch[]> {
    const scored = await Promise.all(
        candidates.slice(0, MAX_CANDIDATES).map(async (c): Promise<ScoredMatch | null> => {
            if (!c.link || !c.image) return null
            try {
                const listing = await embedBoth(c.image)
                const similarity = cosineSimilarity(upload.clip, listing.clip)
                const dino_similarity = cosineSimilarity(upload.dinov2, listing.dinov2)
                const tier = classifyMatch(similarity, dino_similarity)
                if (!tier) return null
                return {
                    title: c.title ?? '',
                    listing_url: c.link,
                    image_url: c.image,
                    similarity,
                    source: sourceOf(c.link),
                    dino_similarity,
                    tier,
                }
            } catch {
                return null
            }
        })
    )
    return scored.filter((m): m is ScoredMatch => m !== null)
}
