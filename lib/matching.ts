// Server-only: the search -> score -> save -> notify pipeline shared by
// /api/check-matches and the daily cron job.

import type { SupabaseClient } from '@supabase/supabase-js'
import { searchGoogleLens } from './lens'
import { parseEmbedding, scoreCandidates, type ScoredMatch } from './scoring'
import { sendMatchEmail } from './sendgrid'

export interface UploadRow {
    id: string
    email: string
    image_url: string
    description: string | null
    embedding: number[] | string | null
}

export async function checkUpload(supabase: SupabaseClient, upload: UploadRow) {
    const uploadEmbedding = parseEmbedding(upload.embedding)
    const candidates = await searchGoogleLens(upload.image_url)
    const found = await scoreCandidates(uploadEmbedding, candidates)

    // The same listing can appear twice in one Lens response.
    const unique = [...new Map(found.map(m => [m.listing_url, m])).values()]

    // Insert only listings never saved for this upload before (rejected ones
    // included, since they're kept as rows), and get back just the rows that
    // were actually inserted. Those are the only ones worth emailing about.
    let newMatches: ScoredMatch[] = []
    if (unique.length > 0) {
        const { data, error } = await supabase
            .from('matches')
            .upsert(
                unique.map(m => ({ upload_id: upload.id, ...m })),
                { onConflict: 'upload_id,listing_url', ignoreDuplicates: true }
            )
            .select('title, listing_url, image_url, similarity, source')
        if (error) throw new Error(`Saving matches failed: ${error.message}`)
        newMatches = data ?? []
    }

    if (newMatches.length > 0) {
        try {
            await sendMatchEmail(upload.email, upload.image_url, upload.description ?? '', newMatches)
        } catch (err) {
            console.error('SendGrid error for upload', upload.id, err)
        }
    }

    return { found, newMatches, totalChecked: candidates.length }
}
