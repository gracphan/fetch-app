import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkUpload, matchingMode, uploadColumns, type UploadRow } from '@/lib/matching'
import { searchStores } from '@/lib/searchStores'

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

    const mode = matchingMode()
    const { data: upload, error } = await supabase
        .from('uploads')
        .select(uploadColumns(mode))
        .eq('id', uploadId)
        .eq('user_id', user.id)
        .single()

    if (error || !upload) {
        return NextResponse.json({ error: 'Upload not found' }, { status: 404 })
    }

    try {
        // The cache table is server-only (no RLS policies), so it's read and
        // written with the admin client. The upload itself was looked up above
        // with the user's own client, so they can only search their own uploads.
        const stores = searchStores(createAdminClient(), mode)
        const { found, newMatches, totalChecked, unscored } = await checkUpload(
            supabase, upload as unknown as UploadRow, { mode, stores }
        )
        return NextResponse.json({
            matches: found,
            new_matches: newMatches.length,
            new_strong: newMatches.filter(m => (m.tier ?? 'strong') === 'strong').length,
            new_possible: newMatches.filter(m => m.tier === 'possible').length,
            total_checked: totalChecked,
            unscored,
        })
    } catch (err) {
        console.error('check-matches failed for upload', uploadId, err)
        return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
}
