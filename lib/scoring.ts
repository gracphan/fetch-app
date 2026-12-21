// Pure scoring logic, shared by the app and the eval scripts. Keep this free
// of server-only imports (Supabase, SendGrid) so it stays easy to test.

import { cosineSimilarity, getEmbedding } from './embedding'

export const SIMILARITY_THRESHOLD = 0.85
export const MAX_CANDIDATES = 10

// One entry from SerpAPI's Google Lens `visual_matches`.
export interface LensResult {
    position?: number
    title?: string
    link?: string
    image?: string
}

export interface ScoredMatch {
    title: string
    listing_url: string
    image_url: string
    similarity: number
    source: string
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
    embed: (imageUrl: string) => Promise<number[]> = getEmbedding,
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
