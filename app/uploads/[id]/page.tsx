// Shows details and matches of one upload

'use client'

import { useEffect, useState } from 'react'
import { use } from 'react'
import { createClient } from '@/lib/supabase/client'

const supabaseAuth = createClient()

export default function UploadDetail({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params)
    const [upload, setUpload] = useState<any>(null)
    const [matches, setMatches] = useState<any[]>([])
    const [loading, setLoading] = useState(true)
    const [checking, setChecking] = useState(false)

    useEffect(() => {
        async function fetchData() {
            const { data: uploadData } = await supabaseAuth
                .from('uploads')
                .select('*')
                .eq('id', id)
                .single()
            setUpload(uploadData)

            const { data: matchData } = await supabaseAuth
                .from('matches')
                .select('*')
                .eq('upload_id', id)
                .order('similarity', { ascending: false })
            setMatches(matchData || [])
            setLoading(false)
        }
        fetchData()
    }, [id])

    const runCheck = async () => {
        setChecking(true)
        await fetch('/api/check-matches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ upload_id: id }),
        })

        const { data: matchData } = await supabaseAuth
            .from('matches')
            .select('*')
            .eq('upload_id', id)
            .order('similarity', { ascending: false })
        setMatches(matchData || [])
        setChecking(false)
    }

    if (loading) return <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>Loading...</main>
    if (!upload) return <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>Upload not found.</main>

    return (
        <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <a href="/uploads" style={{ fontSize: 13, color: '#999', textDecoration: 'none' }}>← Back to uploads</a>
                <button
                    onClick={async () => {
                        await supabaseAuth.auth.signOut()
                        window.location.href = '/login'
                    }}
                    style={{ fontSize: 12, color: '#999', background: 'none', border: 'none', cursor: 'pointer' }}
                >
                    Sign out
                </button>
            </div>

            {/* Upload info */}
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', marginBottom: 32, padding: 16, background: '#f9f9f9', borderRadius: 12 }}>
                <img src={upload.image_url} alt="" width={100} height={100} style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                <div>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>{upload.description || 'No description'}</div>
                    <div style={{ fontSize: 12, color: '#999' }}>{new Date(upload.created_at).toLocaleDateString()}</div>
                    <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{upload.email}</div>
                </div>
            </div>

            {/* Matches */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Matches</h2>
                <button onClick={runCheck} disabled={checking}
                    style={{ padding: '8px 16px', background: '#000', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}>
                    {checking ? 'Searching...' : 'Search now'}
                </button>
            </div>

            {matches.length === 0 && !checking && (
                <p style={{ color: '#999', fontSize: 14 }}>No matches found yet. Hit "Search now" to check.</p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {matches.map((match, i) => {
                    const domain = (() => {
                        try { return new URL(match.listing_url).hostname.replace('www.', '') }
                        catch { return match.source || match.listing_url }
                    })()

                    return (
                        <a key={i} href={match.listing_url} target="_blank" rel="noopener noreferrer"
                            style={{ display: 'flex', gap: 14, padding: 14, background: '#fff', border: '1px solid #eee', borderRadius: 12, textDecoration: 'none', color: 'inherit' }}>
                            <img src={match.image_url} alt="" width={90} height={90}
                                style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: 600, color: '#111', marginBottom: 4, lineHeight: 1.4 }}>
                                    {match.title}
                                </div>
                                <div style={{ fontSize: 12, color: '#888', marginBottom: 6 }}>
                                    {domain}
                                </div>
                                <div style={{ fontSize: 12, color: '#aaa' }}>
                                    {Math.round(match.similarity * 100)}% match
                                </div>
                            </div>
                            <span style={{ color: '#ccc', fontSize: 18, alignSelf: 'center' }}>→</span>
                        </a>
                    )
                })}
            </div>
        </main>
    )
}