'use client'

import { useState } from 'react'

export default function TestMatch() {
    const [uploadId, setUploadId] = useState('')
    const [result, setResult] = useState<unknown>(null)
    const [loading, setLoading] = useState(false)

    const handleTest = async () => {
        setLoading(true)
        setResult(null)
        try {
            const response = await fetch('/api/check-matches', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ upload_id: uploadId }),
            })
            const data = await response.json()
            setResult(data)
        } catch (err) {
            setResult({ error: String(err) })
        }
        setLoading(false)
    }

    return (
        <main style={{ maxWidth: 600, margin: '60px auto', padding: '0 20px' }}>
            <h1>Test Matching</h1>
            <input
                placeholder="Paste upload_id here"
                value={uploadId}
                onChange={(e) => setUploadId(e.target.value)}
                style={{ width: '100%', padding: 10, marginBottom: 10, border: '1px solid #ccc', borderRadius: 6 }}
            />
            <button
                onClick={handleTest}
                disabled={loading}
                style={{ padding: '10px 20px', background: '#000', color: '#fff', borderRadius: 6, border: 'none', cursor: 'pointer' }}
            >
                {loading ? 'Checking...' : 'Check Matches'}
            </button>
            <pre style={{ marginTop: 20, background: '#f5f5f5', padding: 16, borderRadius: 6, overflow: 'auto' }}>
                {result ? JSON.stringify(result, null, 2) : 'No results yet'}
            </pre>
        </main>
    )
}