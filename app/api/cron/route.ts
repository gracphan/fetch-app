import { NextResponse } from 'next/server'
import { pruneEmbeddingCache } from '@/lib/embeddingStore'
import { checkUpload, matchingMode, uploadColumns, type UploadRow } from '@/lib/matching'
import { searchStores } from '@/lib/searchStores'
import { createAdminClient } from '@/lib/supabase/admin'

export async function GET(request: Request) {
    // Verify this is actually coming from Vercel Cron. Fail closed if the
    // secret isn't configured, otherwise "Bearer undefined" would pass.
    const secret = process.env.CRON_SECRET
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const started = Date.now()
    // Create client inside function so env vars are available
    const supabase = createAdminClient()
    const mode = matchingMode()
    const stores = searchStores(supabase, mode)

    const { data: uploads, error } = await supabase
        .from('uploads')
        .select(uploadColumns(mode))
        .eq('status', 'active')
        .not('embedding', 'is', null)

    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }

    console.log(`Processing ${uploads?.length ?? 0} active uploads (matching: ${mode})`)

    const results = []
    const cache = { hits: 0, misses: 0 }
    let failed = 0
    for (const upload of (uploads ?? []) as unknown as UploadRow[]) {
        try {
            const { newMatches, emailed, cache: c } = await checkUpload(supabase, upload, { mode, stores })
            cache.hits += c.hits
            cache.misses += c.misses
            // emailed can be above 0 with no new matches: a retried email.
            if (newMatches.length > 0 || emailed > 0) {
                results.push({ upload_id: upload.id, matches_found: newMatches.length, emailed })
            }
        } catch (err) {
            failed++
            console.error('Error processing upload', upload.id, err)
        }
    }

    try {
        await pruneEmbeddingCache(supabase)
    } catch (err) {
        console.error(err)
    }

    const summary = { processed: uploads?.length ?? 0, failed, mode, results, cache, duration_ms: Date.now() - started }
    console.log('Daily job finished', JSON.stringify({ ...summary, results: results.length }))
    return NextResponse.json(summary)
}
