'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export default function Login() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState('')

  const handleLogin = async () => {
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${location.origin}/auth/callback`,
      },
    })
    setStatus(error ? error.message : 'Check your email for a login link!')
  }

  return (
    <main style={{ maxWidth: 400, margin: '60px auto', padding: '0 20px' }}>
      <h1>Sign in</h1>
      <input
        type="email"
        placeholder="Your email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        style={{ width: '100%', padding: 10, marginBottom: 10, border: '1px solid #ccc', borderRadius: 6 }}
      />
      <button onClick={handleLogin} style={{ padding: '10px 20px', background: '#000', color: '#fff', borderRadius: 6, border: 'none', cursor: 'pointer' }}>
        Send magic link
      </button>
      {status && <p style={{ marginTop: 10, color: '#666' }}>{status}</p>}
    </main>
  )
}