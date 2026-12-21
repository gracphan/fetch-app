// Shows list of user's uploads

'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import type { Upload } from '@/lib/types'

const supabaseAuth = createClient()

type UploadSummary = Pick<Upload, 'id' | 'image_url' | 'description' | 'created_at'>

export default function Uploads() {
    const [uploads, setUploads] = useState<UploadSummary[]>([])
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        async function fetchUploads() {
            const { data: { user } } = await supabaseAuth.auth.getUser()

            if (!user) {
                window.location.href = '/login'
                return
            }

            const { data } = await supabaseAuth
                .from('uploads')
                .select('id, image_url, description, created_at')
                .eq('user_id', user.id)
                .order('created_at', { ascending: false })
            setUploads(data || [])
            setLoading(false)
        }
        fetchUploads()
    }, [])

    if (loading) return <main style={{ maxWidth: 480, margin: '60px auto', padding: '0 20px' }}>Loading...</main>

    return (
        <main style={{ maxWidth: 480, margin: '60px auto', padding: '0 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>My uploads</h1>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <Link href="/" style={{ fontSize: 13, background: '#000', color: '#fff', padding: '8px 14px', borderRadius: 8, textDecoration: 'none' }}>
                        + Upload
                    </Link>
                    <button
                        onClick={async () => {
                            await supabaseAuth.auth.signOut()
                            window.location.href = '/login'
                        }}
                        style={{ fontSize: 13, color: '#999', background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        Sign out
                    </button>
                </div>
            </div>

            {uploads.length === 0 && (
                <p style={{ color: '#666' }}>No uploads yet. <Link href="/" style={{ color: '#000' }}>Upload something →</Link></p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {uploads.map(upload => (
                    <a key={upload.id} href={`/uploads/${upload.id}`}
                        style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14, background: '#fff', border: '1px solid #eee', borderRadius: 12, textDecoration: 'none', color: 'inherit' }}>
                        <img src={upload.image_url} alt="" width={64} height={64}
                            style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 500, color: '#111', marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {upload.description || 'No description'}
                            </div>
                            <div style={{ fontSize: 12, color: '#999' }}>
                                {new Date(upload.created_at).toLocaleDateString()}
                            </div>
                        </div>
                        <span style={{ color: '#ccc', fontSize: 18 }}>→</span>
                    </a>
                ))}
            </div>
        </main>
    )
}