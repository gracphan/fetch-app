import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { checkUpload } from '@/lib/matching'

export async function GET(request: Request) {
    // Verify this is actually coming from Vercel Cron. Fail closed if the
    // secret isn't configured, otherwise "Bearer undefined" would pass.
    const secret = process.env.CRON_SECRET
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Create client inside function so env vars are available
    const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    const { data: uploads, error } = await supabase
        .from('uploads')
        .select('id, email, image_url, description, embedding')
        .eq('status', 'active')
        .not('embedding', 'is', null)

    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }

    console.log(`Processing ${uploads?.length ?? 0} active uploads`)

    const results = []
    for (const upload of uploads ?? []) {
        try {
            const { newMatches } = await checkUpload(supabase, upload)
            if (newMatches.length > 0) {
                results.push({ upload_id: upload.id, matches_found: newMatches.length })
            }
        } catch (err) {
            console.error('Error processing upload', upload.id, err)
        }
    }

    return NextResponse.json({ processed: uploads?.length ?? 0, results })
}
