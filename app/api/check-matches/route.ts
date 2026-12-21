import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkUpload } from '@/lib/matching'

export async function POST(request: Request) {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
        return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const uploadId = body?.upload_id
    if (typeof uploadId !== 'string' || !uploadId) {
        return NextResponse.json({ error: 'upload_id is required' }, { status: 400 })
    }

    const { data: upload, error } = await supabase
        .from('uploads')
        .select('id, email, image_url, description, embedding')
        .eq('id', uploadId)
        .eq('user_id', user.id)
        .single()

    if (error || !upload) {
        return NextResponse.json({ error: 'Upload not found' }, { status: 404 })
    }

    try {
        const { found, newMatches, totalChecked } = await checkUpload(supabase, upload)
        return NextResponse.json({
            matches: found,
            new_matches: newMatches.length,
            total_checked: totalChecked,
        })
    } catch (err) {
        console.error('check-matches failed for upload', uploadId, err)
        return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
}
