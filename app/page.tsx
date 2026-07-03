'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'

const supabaseAuth = createClient()

export default function Home() {
    const [file, setFile] = useState<File | null>(null)
    const [description, setDescription] = useState('')
    const [status, setStatus] = useState('')
    const [userEmail, setUserEmail] = useState<string | null>(null)

    useEffect(() => {
        async function checkAuth() {
            const { data: { user } } = await supabaseAuth.auth.getUser()
            if (!user) {
                window.location.href = '/login'
                return
            }
            setUserEmail(user.email ?? null)
        }
        checkAuth()
    }, [])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!file) {
            setStatus('Please provide an image.')
            return
        }

        setStatus('Uploading...')

        const { data: { user } } = await supabaseAuth.auth.getUser()

        if (!user) {
            setStatus('Please sign in first.')
            window.location.href = '/login'
            return
        }

        const fileExt = file.name.split('.').pop()
        const fileName = `${Date.now()}.${fileExt}`

        const { error: uploadError } = await supabaseAuth.storage
            .from('uploads')
            .upload(fileName, file)

        if (uploadError) {
            setStatus('Upload failed: ' + uploadError.message)
            return
        }

        const { data: urlData } = supabaseAuth.storage
            .from('uploads')
            .getPublicUrl(fileName)

        const { data: insertData, error: insertError } = await supabaseAuth
            .from('uploads')
            .insert({
                email: user.email,
                description,
                image_url: urlData.publicUrl,
                user_id: user.id,
            })
            .select('id')
            .single()

        if (insertError || !insertData) {
            setStatus('Save failed: ' + insertError?.message)
            return
        }

        const uploadId = insertData.id

        setStatus('Generating embedding...')

        const embedUrl = `https://gracephan-clip-embeddings.hf.space/embed?image_url=${encodeURIComponent(urlData.publicUrl)}`
        console.log('step 6: embed URL being called:', embedUrl)

        const embedResponse = await fetch(embedUrl)
        console.log('step 7: embed response status', embedResponse.status)

        const embedData = await embedResponse.json()
        console.log('embed response:', embedData)

        console.log('about to update row with id:', uploadId)
        console.log('typeof uploadId:', typeof uploadId)

        const { error: embedError, data: embedUpdateData } = await supabaseAuth
            .from('uploads')
            .update({ embedding: embedData.embedding })
            .eq('id', uploadId)
            .select('id, embedding')

        console.log('embed update error:', embedError)
        console.log('embed update data:', embedUpdateData)

        if (embedError) {
            setStatus('Embedding save failed: ' + embedError.message)
            return
        }

        window.location.href = `/uploads/${uploadId}`
    }

    if (!userEmail) return null

    return (
        <main style={{ maxWidth: 480, margin: '60px auto', padding: '0 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                <div>
                    <h1 style={{ fontSize: 24, marginBottom: 4 }}>What are you looking for?</h1>
                    <p style={{ color: '#666', fontSize: 13 }}>Signed in as {userEmail}</p>
                </div>
                <a href="/uploads" style={{ fontSize: 13, color: '#999', textDecoration: 'none' }}>My uploads →</a>
            </div>

            <p style={{ color: '#666', marginBottom: 24 }}>
                Upload a photo and we'll notify you when we find something similar.
            </p>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
                <textarea
                    placeholder="Optional description (e.g. 'pink stuffed pig, about 10 inches')"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={3}
                    style={{ padding: 10, border: '1px solid #ccc', borderRadius: 6 }}
                />
                <button
                    type="submit"
                    style={{ padding: 12, background: '#000', color: '#fff', borderRadius: 6, border: 'none', cursor: 'pointer' }}
                >
                    Submit
                </button>
                {status && <p style={{ color: '#666' }}>{status}</p>}
            </form>
        </main>
    )
}