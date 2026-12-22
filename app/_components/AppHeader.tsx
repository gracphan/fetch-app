'use client'

import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { buttonPrimary, buttonQuiet } from './ui'

export function Logo() {
    return (
        <span className="flex items-center gap-3">
            <span aria-hidden className="grid size-[22px] place-items-center rounded-full border-2 border-coral/45">
                <span className="size-2 rounded-full bg-coral" />
            </span>
            <span className="font-serif text-[26px] font-semibold leading-none tracking-tight text-ink">Fetch</span>
        </span>
    )
}

export function AppHeader({ showNewSearch = true }: { showNewSearch?: boolean }) {
    const signOut = async () => {
        await createClient().auth.signOut()
        window.location.href = '/login'
    }

    return (
        <header className="border-b border-line bg-paper">
            <div className="mx-auto flex h-[76px] max-w-7xl items-center justify-between px-6 sm:px-10">
                <Link href="/uploads" aria-label="Fetch, my searches">
                    <Logo />
                </Link>
                <nav className="flex items-center gap-1 sm:gap-3">
                    <Link href="/uploads" className="hidden px-2 text-[15px] font-medium text-ink hover:text-muted sm:inline">
                        My searches
                    </Link>
                    {showNewSearch && <Link href="/" className={buttonPrimary}>New search</Link>}
                    <button onClick={signOut} className={buttonQuiet}>Sign out</button>
                </nav>
            </div>
        </header>
    )
}
