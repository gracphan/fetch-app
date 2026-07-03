import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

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

    const foundMatches = []
    const errors = []

    for (const match of visualMatches.slice(0, 10)) {
        try {
            const embedResponse = await fetch(
                `https://gracephan-clip-embeddings.hf.space/embed?image_url=${encodeURIComponent(match.image)}`
            )

            if (!embedResponse.ok) {
                errors.push({ image: match.image, status: embedResponse.status })
                continue
            }

            const embedData = await embedResponse.json()
            if (!embedData.embedding) continue

            const similarity = cosineSimilarity(uploadEmbedding, embedData.embedding)

            if (similarity > 0.85) {
                foundMatches.push({
                    title: match.title,
                    link: match.link,
                    image: match.image,
                    similarity,
                })
            }
        } catch (err) {
            errors.push({ image: match.image, error: String(err) })
        }
    }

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

        await supabase
            .from('matches')
            .upsert(matchRows, { onConflict: 'upload_id,listing_url' })
    }

    return NextResponse.json({ matches: foundMatches, errors, total_checked: visualMatches.length })
}

function cosineSimilarity(a: number[], b: number[]): number {
    const dot = a.reduce((sum, val, i) => sum + val * b[i], 0)
    const magA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0))
    const magB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0))
    return dot / (magA * magB)
}