// Shows one search (upload): the item, its matches, and its possible matches.

'use client'

import { use, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import type { Match, Upload } from '@/lib/types'
import { AppHeader } from '../../_components/AppHeader'
import { MatchCard } from '../../_components/MatchCard'
import {
    buttonOutline, buttonPrimary, buttonQuiet, checkedLabel, countLabel, Dot, Eyebrow, formatDate, LoadingPage, Page, Spinner,
} from '../../_components/ui'

const supabaseAuth = createClient()

async function fetchMatches(uploadId: string, rejected: boolean): Promise<Match[]> {
    const { data } = await supabaseAuth
        .from('matches')
        .select('*')
        .eq('upload_id', uploadId)
        .eq('rejected', rejected)
        .order('similarity', { ascending: false })
    return data ?? []
}

// Rows from before combined matching have no tier: they count as matches.
const isStrong = (m: Match) => (m.tier ?? 'strong') === 'strong' || m.confirmed

type Notice = { kind: 'found' | 'info' | 'error'; text: string }

const grid = 'mt-6 grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 lg:grid-cols-4'

function SectionHeading({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
    return (
        <div className="flex items-start justify-between gap-4">
            <h2 className="font-serif text-[30px] font-medium leading-tight tracking-[-0.015em] sm:text-[34px]">
                {title} {count !== undefined && <em className="text-muted">{count}</em>}
            </h2>
            {children}
        </div>
    )
}

export default function UploadDetail({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>
    searchParams: Promise<{ new?: string }>
}) {
    const { id } = use(params)
    const { new: isNewUpload } = use(searchParams)
    const [upload, setUpload] = useState<Upload | null>(null)
    const [matches, setMatches] = useState<Match[]>([])
    const [dismissed, setDismissed] = useState<Match[] | null>(null)
    const [loading, setLoading] = useState(true)
    const [checking, setChecking] = useState(false)
    const [notice, setNotice] = useState<Notice | null>(null)
    const [showPossible, setShowPossible] = useState<boolean | null>(null)
    const [showDismissed, setShowDismissed] = useState(false)
    // Matches found after this moment are marked "New". It's when the user
    // last opened this search (or now, the first time).
    const [seenAt, setSeenAt] = useState<number>(0)
    const autoSearched = useRef(false)

    const runCheck = async () => {
        setChecking(true)
        setNotice(null)
        try {
            const res = await fetch('/api/check-matches', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ upload_id: id }),
            })
            const body = await res.json().catch(() => null)
            if (!res.ok || !body) throw new Error(body?.error ?? `Search failed (${res.status})`)

            const strong: number = body.new_strong ?? body.new_matches ?? 0
            const possible: number = body.new_possible ?? 0
            if (body.total_checked === 0) {
                setNotice({ kind: 'info', text: "The search didn't return any listings for this photo. A clearer photo of just the item may help." })
            } else if (strong > 0) {
                setNotice({
                    kind: 'found',
                    text: `Found ${countLabel(strong, 'new match', 'new matches')}`
                        + (possible > 0 ? ` and ${countLabel(possible, 'possible match', 'possible matches')}.` : '.'),
                })
            } else if (possible > 0) {
                setNotice({ kind: 'info', text: `No close matches yet, but ${countLabel(possible, 'possible match', 'possible matches')} to look at below.` })
            } else if (body.unscored > 0) {
                setNotice({ kind: 'info', text: `Nothing new, but ${countLabel(body.unscored, 'listing', 'listings')} couldn't be checked. Fetch will try again tomorrow.` })
            } else {
                setNotice({ kind: 'info', text: "Nothing new this time. Fetch will keep checking every day." })
            }
            setMatches(await fetchMatches(id, false))
            setUpload(u => (u ? { ...u, last_checked_at: new Date().toISOString() } : u))
        } catch (err) {
            console.error(err)
            setNotice({ kind: 'error', text: 'The search failed. Please try again in a minute.' })
        } finally {
            setChecking(false)
        }
    }

    useEffect(() => {
        async function load() {
            const openedAt = Date.now()
            const { data: uploadData } = await supabaseAuth.from('uploads').select('*').eq('id', id).single()
            setUpload(uploadData)
            setSeenAt(uploadData?.last_viewed_at ? new Date(uploadData.last_viewed_at).getTime() : openedAt)
            setMatches(await fetchMatches(id, false))
            setLoading(false)

            if (uploadData) {
                // Optional column: ignore the error if it doesn't exist yet.
                const { error } = await supabaseAuth.from('uploads').update({ last_viewed_at: new Date(openedAt).toISOString() }).eq('id', id)
                if (error) console.warn('Could not record last_viewed_at:', error.message)
            }

            // A brand-new upload runs its first search right away, so it always
            // ends with an answer instead of an empty page. The ref stops a
            // second search when React runs effects twice in development.
            if (uploadData && isNewUpload === '1' && !autoSearched.current) {
                autoSearched.current = true
                window.history.replaceState(null, '', `/uploads/${id}`)
                await runCheck()
            }
        }
        load()
        // runCheck only reads `id`, which is already a dependency.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, isNewUpload])

    const update = async (matchId: string, values: Partial<Match>) => {
        await supabaseAuth.from('matches').update(values).eq('id', matchId)
    }

    const toggleConfirmed = async (match: Match) => {
        const confirmed = !match.confirmed
        await update(match.id, { confirmed })
        setMatches(matches.map(m => (m.id === match.id ? { ...m, confirmed } : m)))
    }

    const rejectMatch = async (match: Match) => {
        await update(match.id, { rejected: true, confirmed: false })
        setMatches(matches.filter(m => m.id !== match.id))
        if (dismissed) setDismissed([{ ...match, rejected: true, confirmed: false }, ...dismissed])
    }

    const restoreMatch = async (match: Match) => {
        await update(match.id, { rejected: false })
        setDismissed((dismissed ?? []).filter(m => m.id !== match.id))
        setMatches(await fetchMatches(id, false))
    }

    // Dismiss every match the user hasn't confirmed. Confirmed matches are kept:
    // they're the user's "this is it" answers.
    const clearMatches = async () => {
        if (!confirm("Dismiss every match you haven't marked as the one?")) return
        await supabaseAuth.from('matches').update({ rejected: true }).eq('upload_id', id).eq('confirmed', false)
        setMatches(matches.filter(m => m.confirmed))
        setDismissed(null)
    }

    const toggleDismissed = async () => {
        if (!showDismissed && dismissed === null) setDismissed(await fetchMatches(id, true))
        setShowDismissed(!showDismissed)
    }

    const toggleStatus = async () => {
        if (!upload) return
        const status = upload.status === 'active' ? 'paused' : 'active'
        await supabaseAuth.from('uploads').update({ status }).eq('id', id)
        setUpload({ ...upload, status })
    }

    const deleteUpload = async () => {
        if (!confirm('Delete this search and all its matches?')) return
        await supabaseAuth.from('uploads').delete().eq('id', id)
        window.location.href = '/uploads'
    }

    if (loading) return <><AppHeader /><LoadingPage /></>
    if (!upload) {
        return (
            <>
                <AppHeader />
                <Page width="max-w-xl">
                    <h1 className="font-serif text-4xl font-medium tracking-[-0.02em]">Search not found</h1>
                    <p className="mt-2 text-muted">It may have been deleted.</p>
                    <Link href="/uploads" className={`${buttonOutline} mt-6`}>Back to my searches</Link>
                </Page>
            </>
        )
    }

    const isNew = (m: Match) => !!m.created_at && new Date(m.created_at).getTime() > seenAt
    const strong = matches.filter(isStrong)
    const possible = matches.filter(m => !isStrong(m))
    const possibleOpen = showPossible ?? strong.length === 0
    const eyebrow = upload.status === 'paused' ? 'Paused' : checkedLabel(upload.last_checked_at) ?? 'Searching daily'

    return (
        <>
            <AppHeader />
            <Page>
                <Link href="/uploads" className="text-[15px] text-muted hover:text-ink">← My searches</Link>

                {/* The item */}
                <section className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-center">
                    <img src={upload.image_url} alt="" className="size-32 shrink-0 rounded-2xl bg-[#ece8e1] object-cover sm:size-[154px]" />
                    <div className="min-w-0 flex-1">
                        <Eyebrow>{eyebrow}</Eyebrow>
                        <h1 className="mt-2 font-serif text-4xl font-medium leading-[1.1] tracking-[-0.02em] sm:text-[44px]">
                            {upload.description || 'Untitled item'}
                        </h1>
                        <p className="mt-2 text-[15px] text-muted">
                            Added {formatDate(upload.created_at)} · {upload.status === 'active' ? 'Fetch checks for it every day' : 'Not being checked'}
                        </p>
                        <div className="mt-5 flex flex-wrap items-center gap-2">
                            <button onClick={runCheck} disabled={checking} className={buttonPrimary}>
                                {checking && <Spinner />}
                                {checking ? 'Searching…' : 'Search now'}
                            </button>
                            <button onClick={toggleStatus} className={buttonOutline}>
                                {upload.status === 'active' ? 'Pause' : 'Resume'}
                            </button>
                            <button onClick={deleteUpload} className={`${buttonQuiet} hover:!text-coral-dark`}>Delete</button>
                        </div>
                    </div>
                </section>

                {(checking || notice) && (
                    <p
                        role="status"
                        className={`mt-8 flex items-center gap-3 rounded-2xl border px-5 py-4 text-[15px] ${
                            notice?.kind === 'error' && !checking ? 'border-coral/30 bg-coral-soft text-coral-dark' : 'border-line bg-white'
                        }`}
                    >
                        {checking
                            ? <><Spinner /> Searching the web for listings like this. This usually takes 10–30 seconds.</>
                            : <>{notice!.kind === 'found' ? <Dot /> : notice!.kind === 'info' ? <Dot hollow /> : null}{notice!.text}</>}
                    </p>
                )}

                {/* Matches */}
                <section className="mt-16">
                    <SectionHeading title="Matches" count={strong.length}>
                        {matches.some(m => !m.confirmed) && (
                            <button onClick={clearMatches} className="shrink-0 pt-3 text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink">
                                Dismiss all
                            </button>
                        )}
                    </SectionHeading>
                    <p className="mt-1 text-[17px] text-muted">Listings that look like your item. New ones are emailed to you.</p>

                    {strong.length === 0 ? (
                        <div className="mt-6 rounded-2xl border border-dashed border-ink/15 px-6 py-14 text-center text-[15px] text-muted">
                            {checking ? 'Looking…' : upload.status === 'active'
                                ? "Nothing yet. We'll email you the moment one turns up."
                                : 'Nothing yet, and this search is paused. Resume it to keep checking daily.'}
                        </div>
                    ) : (
                        <div className={grid}>
                            {strong.map(m => (
                                <MatchCard key={m.id} match={m} isNew={isNew(m)} onConfirm={() => toggleConfirmed(m)} onReject={() => rejectMatch(m)} />
                            ))}
                        </div>
                    )}
                </section>

                {/* Possible matches */}
                {possible.length > 0 && (
                    <section className="mt-20">
                        <SectionHeading title="Possible matches" count={possible.length}>
                            <button
                                onClick={() => setShowPossible(!possibleOpen)}
                                className="shrink-0 pt-3 text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink"
                            >
                                {possibleOpen ? 'Hide' : 'Show'}
                            </button>
                        </SectionHeading>
                        <p className="mt-1 text-[17px] text-muted">
                            Close, but less certain, so they aren&rsquo;t emailed. Mark one &ldquo;This is it!&rdquo; to move it up.
                        </p>
                        {possibleOpen && (
                            <div className={grid}>
                                {possible.map(m => (
                                    <MatchCard key={m.id} match={m} isNew={isNew(m)} onConfirm={() => toggleConfirmed(m)} onReject={() => rejectMatch(m)} />
                                ))}
                            </div>
                        )}
                    </section>
                )}

                {/* Dismissed */}
                <section className="mt-20 border-t border-line pt-8">
                    <button onClick={toggleDismissed} className="text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink">
                        {showDismissed ? 'Hide dismissed' : 'Show dismissed'}
                    </button>
                    {showDismissed && dismissed && (
                        dismissed.length === 0 ? (
                            <p className="mt-4 text-[15px] text-muted">Nothing dismissed.</p>
                        ) : (
                            <div className={grid}>
                                {dismissed.map(m => (
                                    <MatchCard key={m.id} match={m} dismissed onRestore={() => restoreMatch(m)} />
                                ))}
                            </div>
                        )
                    )}
                </section>
            </Page>
        </>
    )
}
