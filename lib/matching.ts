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

type SavedMatch = ScoredMatch & { id: string }

const isStrong = (m: ScoredMatch) => (m.tier ?? 'strong') === 'strong'

// Emails every strong match that hasn't been emailed yet, including ones from
// earlier runs whose email failed, and returns how many were sent. emailed_at is
// set only after SendGrid accepts the email, so a failure is retried on the next
// search. (A crash between the two can repeat an email, but never lose one.)
// Never fails the search: the matches are already saved.
async function emailPendingMatches(supabase: SupabaseClient, upload: UploadRow, newMatches: ScoredMatch[]): Promise<number> {
    try {
        // '*' because the tier column may not exist in clip mode.
        const { data, error } = await supabase
            .from('matches')
            .select('*')
            .eq('upload_id', upload.id)
            .eq('rejected', false)
            .is('emailed_at', null)

        // 42703 = undefined column: emailed_at hasn't been added yet (see the
        // README). Email just the new matches, without retries.
        const canTrack = error?.code !== '42703'
        if (error && canTrack) throw new Error(`Loading unsent matches failed: ${error.message}`)

        // Possible matches are saved for the app but never emailed.
        const pending = ((data ?? []) as SavedMatch[]).filter(isStrong)
        const toEmail = canTrack ? pending : newMatches.filter(isStrong)
        if (toEmail.length === 0) return 0

        await sendMatchEmail(upload.email, upload.image_url, upload.description ?? '', toEmail)

        if (canTrack) {
            const { error: markError } = await supabase
                .from('matches')
                .update({ emailed_at: new Date().toISOString() })
                .in('id', pending.map(m => m.id))
            if (markError) console.error('Email sent but emailed_at not saved; it may be sent again. Upload', upload.id, markError.message)
        }
        return toEmail.length
    } catch (err) {
        console.error('Emailing matches failed for upload', upload.id, err)
        return 0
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
    const { found, cache, attempted, failed } = dinoEmbedding
        ? await scoreCombinedWithCache(
            { clip: clipEmbedding, dinov2: dinoEmbedding },
            candidates,
            options.stores?.dinov2 ? (options.stores as CombinedStores) : undefined
        )
        : await scoreWithCache(clipEmbedding, candidates, options.stores?.clip)

    // Nothing could be compared, so this isn't "no matches". Fail the search
    // instead of recording the upload as checked.
    if (attempted > 0 && failed === attempted) {
        throw new Error(`None of the ${attempted} listings could be embedded`)
    }

    // The same listing can appear twice in one Lens response.
    const unique = [...new Map(found.map(m => [m.listing_url, m])).values()]

    // Insert only listings never saved for this upload before (rejected ones
    // included, since they're kept as rows), and get back just the rows that
    // were actually inserted.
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

    const emailed = await emailPendingMatches(supabase, upload, newMatches)

    return { found, newMatches, emailed, totalChecked: candidates.length, unscored: failed, cache }
}
