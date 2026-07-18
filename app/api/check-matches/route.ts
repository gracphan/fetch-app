import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sendMatchEmail } from '@/lib/sendgrid'

export async function POST(request: Request) {
    const { upload_id } = await request.json()

    const supabase = await createClient()

    const { data: upload, error: uploadError } = await supabase
        .from('uploads')
        .select('*')
        .eq('id', upload_id)
        .single()

    if (uploadError || !upload) {
        return NextResponse.json({ error: 'Upload not found' }, { status: 404 })
    }

    const uploadEmbedding = typeof upload.embedding === 'string'
        ? JSON.parse(upload.embedding)
        : upload.embedding

    const lensResponse = await fetch(
        `https://serpapi.com/search?engine=google_lens&url=${encodeURIComponent(upload.image_url)}&type=visual_matches&api_key=${process.env.SERPAPI_KEY}`
    )

    if (!lensResponse.ok) {
        return NextResponse.json({ error: 'SerpAPI request failed', status: lensResponse.status }, { status: 500 })
    }

    const lensData = await lensResponse.json()
    const visualMatches = lensData.visual_matches || []

    // Run all 10 CLIP calls in parallel
    const results = await Promise.all(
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
                    return {
                        title: match.title,
                        link: match.link,
                        image: match.image,
                        similarity,
                    }
                }
                return null
            } catch {
                return null
            }
        })
    )

    const foundMatches = results.filter(Boolean) as any[]

    if (foundMatches.length > 0) {
        const matchRows = foundMatches.map(m => ({
            upload_id,
            listing_url: m.link,
            title: m.title,
            image_url: m.image,
            similarity: m.similarity,
            source: (() => {
                try { return new URL(m.link).hostname.replace('www.', '') }
                catch { return 'unknown' }
            })(),
        }))

        // Fetch already-rejected listing URLs for this upload
        const { data: rejectedMatches } = await supabase
            .from('matches')
            .select('listing_url')
            .eq('upload_id', upload_id)
            .eq('rejected', true)

        const rejectedUrls = new Set((rejectedMatches || []).map((m: any) => m.listing_url))

        // Filter out rejected matches before upserting
        const filteredRows = matchRows.filter(m => !rejectedUrls.has(m.listing_url))

        if (filteredRows.length > 0) {
            await supabase
                .from('matches')
                .upsert(filteredRows, { onConflict: 'upload_id,listing_url' })

            console.log('attempting to send email to:', upload.email)
            console.log('filteredRows count:', filteredRows.length)

            // Send email notification if matches found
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
                console.error('SendGrid error:', err)
                // Don't fail the whole request if email fails
            }
        }
    }

    return NextResponse.json({ matches: foundMatches, total_checked: visualMatches.length })
}

function cosineSimilarity(a: number[], b: number[]): number {
    const dot = a.reduce((sum, val, i) => sum + val * b[i], 0)
    const magA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0))
    const magB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0))
    return dot / (magA * magB)
}