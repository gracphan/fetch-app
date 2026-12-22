// The user's searches: the ones that turned something up, then the rest.

'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { Match, Upload } from '@/lib/types'
import { AppHeader } from '../_components/AppHeader'
import { LoadingPage } from '../_components/ui'
import { SearchesView, type Summary } from '../_components/SearchesView'

const supabaseAuth = createClient()

// Rows from before combined matching have no tier: they count as matches.
const isStrong = (m: Match) => (m.tier ?? 'strong') === 'strong' || m.confirmed

function summarize(uploads: Upload[], matches: Match[]): Summary[] {
    return uploads.map(upload => {
        const own = matches.filter(m => m.upload_id === upload.id)
        const strong = own.filter(isStrong)
        // "New" means found since the user last opened the search.
        const seen = upload.last_viewed_at ? new Date(upload.last_viewed_at).getTime() : null
        const newMatches = seen === null ? 0 : strong.filter(m => m.created_at && new Date(m.created_at).getTime() > seen).length
        return { upload, matches: strong.length, newMatches, possible: own.length - strong.length }
    })
}

export default function Uploads() {
    const [summaries, setSummaries] = useState<Summary[]>([])
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        async function load() {
            const { data: { user } } = await supabaseAuth.auth.getUser()
            if (!user) {
                window.location.href = '/login'
                return
            }
            // select('*') so optional columns (last_checked_at, created_at, ...)
            // come back when they exist, without failing when they don't.
            const [{ data: uploads }, { data: matches }] = await Promise.all([
                supabaseAuth.from('uploads').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
                supabaseAuth.from('matches').select('*').eq('rejected', false),
            ])
            setSummaries(summarize(uploads ?? [], matches ?? []))
            setLoading(false)
        }
        load()
    }, [])

    if (loading) return <><AppHeader /><LoadingPage /></>
    return <SearchesView summaries={summaries} />
}
