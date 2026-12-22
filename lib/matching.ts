// Server-only: the search -> score -> save -> notify pipeline shared by
// /api/check-matches and the daily cron job.

import type { SupabaseClient } from '@supabase/supabase-js'
import { scoreCombinedWithCache, scoreWithCache, type CombinedStores } from './cachedScoring'
import type { EmbeddingStore } from './embeddingStore'
import { searchGoogleLens } from './lens'
import { parseEmbedding, type ScoredMatch } from './scoring'
import { sendMatchEmail } from './sendgrid'

// How listings are matched:
//   clip      CLIP alone, above 0.85. Every match is emailed. (The original app.)
//   combined  CLIP + DINOv2 in two tiers: "strong" matches (both models agree)
//             are emailed; "possible" ones are only shown in the app.
// Set MATCHING_MODE=combined to switch. Combined mode needs the SQL in the
// README (dino_embedding, tier and dino_similarity columns).
export type MatchingMode = 'clip' | 'combined'

export function matchingMode(): MatchingMode {
    return process.env.MATCHING_MODE === 'combined' ? 'combined' : 'clip'
}

// The upload columns a search needs. clip mode doesn't ask for dino_embedding,
// so it keeps working before the new column exists.
export function uploadColumns(mode: MatchingMode): string {
    const base = 'id, email, image_url, description, embedding'
    return mode === 'combined' ? `${base}, dino_embedding` : base
}

export interface UploadRow {
    id: string
    email: string
    image_url: string
    description: string | null
    embedding: number[] | string | null
    dino_embedding?: number[] | string | null
}

export interface CheckOptions {
    mode?: MatchingMode
    // Listing-embedding caches (see cachedScoring.ts). dinov2 is used in combined mode.
    stores?: { clip: EmbeddingStore; dinov2?: EmbeddingStore }
}

// Records when the upload was last searched, for "Checked this morning" in the
// app. Never fails the search (the column is optional; see the README).
async function markChecked(supabase: SupabaseClient, uploadId: string) {
    try {
        const { error } = await supabase
            .from('uploads')
            .update({ last_checked_at: new Date().toISOString() })
            .eq('id', uploadId)
        if (error) console.warn('Could not record last_checked_at:', error.message)
    } catch (err) {
        console.warn('Could not record last_checked_at:', err)
    }
}

export async function checkUpload(supabase: SupabaseClient, upload: UploadRow, options: CheckOptions = {}) {
    const mode = options.mode ?? 'clip'
    const clipEmbedding = parseEmbedding(upload.embedding)
    // Uploads made before combined mode have no DINOv2 embedding until
    // `npm run reembed` fills it in. They're matched with CLIP alone.
    const dinoEmbedding = mode === 'combined' && upload.dino_embedding != null
        ? parseEmbedding(upload.dino_embedding)
        : null

    const candidates = await searchGoogleLens(upload.image_url)
    const { found, cache } = dinoEmbedding
        ? await scoreCombinedWithCache(
            { clip: clipEmbedding, dinov2: dinoEmbedding },
            candidates,
            options.stores?.dinov2 ? (options.stores as CombinedStores) : undefined
        )
        : await scoreWithCache(clipEmbedding, candidates, options.stores?.clip)

    // The same listing can appear twice in one Lens response.
    const unique = [...new Map(found.map(m => [m.listing_url, m])).values()]

    // Insert only listings never saved for this upload before (rejected ones
    // included, since they're kept as rows), and get back just the rows that
    // were actually inserted. Those are the only ones worth emailing about.
    let newMatches: ScoredMatch[] = []
    if (unique.length > 0) {
        const rows = unique.map(m => mode === 'combined'
            ? { upload_id: upload.id, ...m, tier: m.tier ?? 'strong', dino_similarity: m.dino_similarity ?? null }
            // clip mode writes exactly the original columns.
            : { upload_id: upload.id, title: m.title, listing_url: m.listing_url, image_url: m.image_url, similarity: m.similarity, source: m.source })
        const { data, error } = await supabase
            .from('matches')
            .upsert(rows, { onConflict: 'upload_id,listing_url', ignoreDuplicates: true })
            .select(mode === 'combined'
                ? 'title, listing_url, image_url, similarity, source, tier, dino_similarity'
                : 'title, listing_url, image_url, similarity, source')
        if (error) throw new Error(`Saving matches failed: ${error.message}`)
        newMatches = (data ?? []) as unknown as ScoredMatch[]
    }

    await markChecked(supabase, upload.id)

    // Possible matches are saved for the app but never emailed.
    const toEmail = newMatches.filter(m => (m.tier ?? 'strong') === 'strong')
    if (toEmail.length > 0) {
        try {
            await sendMatchEmail(upload.email, upload.image_url, upload.description ?? '', toEmail)
        } catch (err) {
            console.error('SendGrid error for upload', upload.id, err)
        }
    }

    return { found, newMatches, emailed: toEmail.length, totalChecked: candidates.length, cache }
}
