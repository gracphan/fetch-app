import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sendMatchEmail } from '@/lib/sendgrid'

export async function GET(request: Request) {
    // Verify this is actually coming from Vercel Cron
    const authHeader = request.headers.get('authorization')
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Create client inside function so env vars are available
    const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    // Get all active uploads
    const { data: uploads, error } = await supabase
        .from('uploads')
        .select('*')
        .eq('status', 'active')
        .not('embedding', 'is', null)

    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }

    console.log(`Processing ${uploads?.length || 0} active uploads`)

    const results = []

    for (const upload of uploads || []) {
        try {
            const uploadEmbedding = typeof upload.embedding === 'string'
                ? JSON.parse(upload.embedding)
                : upload.embedding

            const lensResponse = await fetch(
                `https://serpapi.com/search?engine=google_lens&url=${encodeURIComponent(upload.image_url)}&type=visual_matches&api_key=${process.env.SERPAPI_KEY}`
            )

            if (!lensResponse.ok) continue

            const lensData = await lensResponse.json()
            const visualMatches = lensData.visual_matches || []

            const matchResults = await Promise.all(
                visualMatches.slice(0, 10).map(async (match: any) => {
                    try {
                        const embedResponse = await fetch(
                            `https://gracephan-clip-embeddings.hf.space/embed?image_url=${encodeURIComponent(match.image)}`
                        )
                        if (!embedResponse.ok) return null
                        const embedData = await embedResponse.json()
                        if (!embedData.embedding) return null
                        const similarity = cosineSimilarity(uploadEmbedding, embedData.embedding)
                        if (similarity > 0.85) {
                            return { title: match.title, link: match.link, image: match.image, similarity }
                        }
                        return null
                    } catch { return null }
                })
            )

            const foundMatches = matchResults.filter(Boolean) as any[]

            if (foundMatches.length > 0) {
                const matchRows = foundMatches.map(m => ({
                    upload_id: upload.id,
                    listing_url: m.link,
                    title: m.title,
                    image_url: m.image,
                    similarity: m.similarity,
                    source: (() => {
                        try { return new URL(m.link).hostname.replace('www.', '') }
                        catch { return 'unknown' }
                    })(),
                }))

                const { data: rejectedMatches } = await supabase
                    .from('matches')
                    .select('listing_url')
                    .eq('upload_id', upload.id)
                    .eq('rejected', true)

                const rejectedUrls = new Set((rejectedMatches || []).map((m: any) => m.listing_url))
                const filteredRows = matchRows.filter(m => !rejectedUrls.has(m.listing_url))

                if (filteredRows.length > 0) {
                    await supabase
                        .from('matches')
                        .upsert(filteredRows, { onConflict: 'upload_id,listing_url' })

                    try {
                        await sendMatchEmail(
                            upload.email,
                            upload.image_url,
                            upload.description || '',
                            filteredRows.map(m => ({
                                title: m.title,
                                listing_url: m.listing_url,
                                image_url: m.image_url,
                                similarity: m.similarity,
                                source: m.source,
                            }))
                        )
                    } catch (err) {
                        console.error('SendGrid error for upload', upload.id, err)
                    }
                }

                results.push({ upload_id: upload.id, matches_found: filteredRows.length })
            }
        } catch (err) {
            console.error('Error processing upload', upload.id, err)
        }
    }

    return NextResponse.json({ processed: uploads?.length, results })
}

function cosineSimilarity(a: number[], b: number[]): number {
    const dot = a.reduce((sum, val, i) => sum + val * b[i], 0)
    const magA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0))
    const magB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0))
    return dot / (magA * magB)
}