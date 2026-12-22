'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Logo } from '../_components/AppHeader'
import { buttonPrimary, inputClass, Spinner } from '../_components/ui'

export default function Login() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')

  const handleLogin = async (e: { preventDefault(): void }) => {
    e.preventDefault()
    setState('sending')
    setError('')
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    })
    if (error) {
      setError(error.message)
      setState('idle')
    } else {
      setState('sent')
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <div className="w-full max-w-md">
        <div className="mb-10 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-2xl border border-line bg-white p-8 sm:p-10">
          {state === 'sent' ? (
            <div className="text-center">
              <div className="mx-auto mb-5 grid size-12 place-items-center rounded-full bg-coral-soft">
                <span className="size-3 rounded-full bg-coral" />
              </div>
              <h1 className="font-serif text-3xl font-medium tracking-[-0.02em]">Check your email</h1>
              <p className="mt-3 text-[15px] text-muted">
                We sent a sign-in link to <span className="font-medium text-ink">{email}</span>.
              </p>
              <button onClick={() => setState('idle')} className="mt-6 text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink">
                Use a different email
              </button>
            </div>
          ) : (
            <form onSubmit={handleLogin}>
              <h1 className="font-serif text-3xl font-medium tracking-[-0.02em]">
                Welcome <em>back.</em>
              </h1>
              <p className="mt-2 text-[15px] text-muted">We&rsquo;ll email you a sign-in link. No password needed.</p>
              <label htmlFor="email" className="mt-8 block text-[15px] font-medium">Email</label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`${inputClass} mt-2`}
              />
              {error && <p className="mt-3 text-sm text-coral-dark">{error}</p>}
              <button type="submit" disabled={state === 'sending'} className={`${buttonPrimary} mt-6 w-full py-3`}>
                {state === 'sending' && <Spinner />}
                {state === 'sending' ? 'Sending…' : 'Send sign-in link'}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  )
}
