// Shows details and matches of one upload

'use client'

import { useEffect, useState } from 'react'
import { use } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import type { Match, Upload } from '@/lib/types'

const supabaseAuth = createClient()

export default function UploadDetail({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params)
    const [upload, setUpload] = useState<Upload | null>(null)
    const [matches, setMatches] = useState<Match[]>([])
    const [loading, setLoading] = useState(true)
    const [checking, setChecking] = useState(false)
    const [showRejected, setShowRejected] = useState(false)
    const [rejectedMatches, setRejectedMatches] = useState<Match[]>([])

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
                .eq('rejected', false)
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
            .eq('rejected', false)
            .order('similarity', { ascending: false })
        setMatches(matchData || [])
        setChecking(false)
    }

    // Delete an upload and its matches
    const deleteUpload = async () => {
        if (!confirm('Delete this upload and all its matches?')) return
        await supabaseAuth.from('uploads').delete().eq('id', id)
        window.location.href = '/uploads'
    }

    // Reject every match the user hasn't confirmed, so they don't show again.
    // Confirmed matches are kept: they're the user's "this is it" answers.
    const clearMatches = async () => {
        if (!confirm("Clear all matches you haven't marked as the one?")) return
        await supabaseAuth
            .from('matches')
            .update({ rejected: true })
            .eq('upload_id', id)
            .eq('confirmed', false)
        setMatches(matches.filter(m => m.confirmed))
    }

    // Mark (or unmark) a match as the real thing. Confirmed matches are the
    // positive labels used to measure search accuracy.
    const toggleConfirmed = async (matchId: string, confirmed: boolean) => {
        await supabaseAuth
            .from('matches')
            .update({ confirmed })
            .eq('id', matchId)
        setMatches(matches.map(m => m.id === matchId ? { ...m, confirmed } : m))
    }

    // Reject match, sets rejected=true in DB and removes from UI
    const rejectMatch = async (matchId: string) => {
        await supabaseAuth
            .from('matches')
            .update({ rejected: true, confirmed: false })
            .eq('id', matchId)
        setMatches(matches.filter(m => m.id !== matchId))
    }

    const fetchRejected = async () => {
        const { data } = await supabaseAuth
            .from('matches')
            .select('*')
            .eq('upload_id', id)
            .eq('rejected', true)
            .order('similarity', { ascending: false })
        setRejectedMatches(data || [])
    }

    const toggleRejected = async () => {
        if (!showRejected && rejectedMatches.length === 0) {
            await fetchRejected()
        }
        setShowRejected(!showRejected)
    }

    const restoreMatch = async (matchId: string) => {
        await supabaseAuth
            .from('matches')
            .update({ rejected: false })
            .eq('id', matchId)
        setRejectedMatches(rejectedMatches.filter(m => m.id !== matchId))
        // Refresh active matches to include the restored one
        const { data: matchData } = await supabaseAuth
            .from('matches')
            .select('*')
            .eq('upload_id', id)
            .eq('rejected', false)
            .order('similarity', { ascending: false })
        setMatches(matchData || [])
    }

    const toggleStatus = async () => {
        if (!upload) return
        const newStatus = upload.status === 'active' ? 'paused' : 'active'
        await supabaseAuth
            .from('uploads')
            .update({ status: newStatus })
            .eq('id', id)
        setUpload({ ...upload, status: newStatus })
    }

    if (loading) return <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>Loading...</main>
    if (!upload) return <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>Upload not found.</main>

    return (
        <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <Link href="/uploads" style={{ fontSize: 13, color: '#999', textDecoration: 'none' }}>← Back to uploads</Link>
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
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', marginBottom: 24, padding: 16, background: '#f9f9f9', borderRadius: 12 }}>
                <img src={upload.image_url} alt="" width={100} height={100} style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>{upload.description || 'No description'}</div>
                    <div style={{ fontSize: 12, color: '#999' }}>{new Date(upload.created_at).toLocaleDateString()}</div>
                    <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{upload.email}</div>
                </div>
                <div style={{ fontSize: 12, marginTop: 4 }}>
                    <span style={{
                        background: upload.status === 'active' ? '#E8F7EF' : '#f5f5f5',
                        color: upload.status === 'active' ? '#2D7A4F' : '#999',
                        padding: '2px 8px',
                        borderRadius: 20,
                        fontSize: 11,
                        fontWeight: 500
                    }}>
                        {upload.status === 'active' ? '● Searching' : '○ Paused'}
                    </span>
                </div>
                <button
                    onClick={deleteUpload}
                    style={{ fontSize: 12, color: '#cc0000', background: 'none', border: 'none', cursor: 'pointer', flexShrink: 0 }}
                >
                    Delete
                </button>
                <button
                    onClick={toggleStatus}
                    style={{
                        fontSize: 12,
                        color: upload.status === 'active' ? '#999' : '#2D7A4F',
                        background: 'none',
                        border: '1px solid #eee',
                        borderRadius: 6,
                        padding: '4px 10px',
                        cursor: 'pointer',
                        flexShrink: 0
                    }}
                >
                    {upload.status === 'active' ? 'Pause searching' : 'Resume searching'}
                </button>
            </div>

            {/* Matches header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Matches</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                    {matches.length > 0 && (
                        <button
                            onClick={clearMatches}
                            style={{ padding: '8px 14px', background: 'none', color: '#999', border: '1px solid #eee', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}
                        >
                            Clear all
                        </button>
                    )}
                    <button
                        onClick={runCheck}
                        disabled={checking}
                        style={{ padding: '8px 16px', background: '#000', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}
                    >
                        {checking ? 'Searching...' : 'Search now'}
                    </button>
                </div>
            </div>


            {matches.length === 0 && !checking && (
                <p style={{ color: '#999', fontSize: 14 }}>No matches found yet. Hit &ldquo;Search now&rdquo; to check.</p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {matches.map((match) => {
                    const domain = (() => {
                        try { return new URL(match.listing_url).hostname.replace('www.', '') }
                        catch { return match.source || match.listing_url }
                    })()

                    return (
                        <div key={match.id} style={{ display: 'flex', gap: 14, padding: 14, background: match.confirmed ? '#F3FBF6' : '#fff', border: match.confirmed ? '1px solid #2D7A4F' : '1px solid #eee', borderRadius: 12 }}>
                            <a href={match.listing_url} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', gap: 14, flex: 1, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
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
                            </a>
                            <button
                                onClick={() => toggleConfirmed(match.id, !match.confirmed)}
                                style={{
                                    fontSize: 12,
                                    color: match.confirmed ? '#fff' : '#2D7A4F',
                                    background: match.confirmed ? '#2D7A4F' : 'none',
                                    border: '1px solid #2D7A4F',
                                    borderRadius: 6,
                                    cursor: 'pointer',
                                    flexShrink: 0,
                                    alignSelf: 'center',
                                    padding: '4px 10px',
                                }}
                                title={match.confirmed ? 'Undo' : 'This is the item I was looking for'}
                            >
                                {match.confirmed ? '✓ This is it' : 'This is it!'}
                            </button>
                            <button
                                onClick={() => rejectMatch(match.id)}
                                style={{ fontSize: 18, color: '#ccc', background: 'none', border: 'none', cursor: 'pointer', flexShrink: 0, alignSelf: 'center', padding: '4px 8px' }}
                                title="Not a match"
                            >
                                ✕
                            </button>
                        </div>
                    )
                })}
            </div>

            {/* Rejected matches toggle */}
            <div style={{ marginTop: 24 }}>
                <button
                    onClick={toggleRejected}
                    style={{ fontSize: 13, color: '#999', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                    {showRejected ? '▾ Hide rejected' : '▸ Show rejected matches'}
                </button>

                {showRejected && (
                    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {rejectedMatches.length === 0 && (
                            <p style={{ color: '#ccc', fontSize: 13 }}>No rejected matches.</p>
                        )}
                        {rejectedMatches.map((match) => {
                            const domain = (() => {
                                try { return new URL(match.listing_url).hostname.replace('www.', '') }
                                catch { return match.source || match.listing_url }
                            })()

                            return (
                                <div key={match.id} style={{ display: 'flex', gap: 14, padding: 14, background: '#fafafa', border: '1px solid #eee', borderRadius: 12, opacity: 0.6 }}>
                                    <a href={match.listing_url} target="_blank" rel="noopener noreferrer"
                                        style={{ display: 'flex', gap: 14, flex: 1, textDecoration: 'none', color: 'inherit', minWidth: 0 }}>
                                        <img src={match.image_url} alt="" width={70} height={70}
                                            style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0, filter: 'grayscale(50%)' }} />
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
                                    </a>
                                    <button
                                        onClick={() => restoreMatch(match.id)}
                                        style={{ fontSize: 12, color: '#888', background: 'none', border: '1px solid #eee', borderRadius: 6, cursor: 'pointer', flexShrink: 0, alignSelf: 'center', padding: '4px 8px' }}
                                        title="Restore match"
                                    >
                                        Restore
                                    </button>
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>
        </main>
    )
}