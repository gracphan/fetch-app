'use client'

// The "My searches" page itself, given each search's summary.

import { useState } from 'react'
import Link from 'next/link'
import type { Upload } from '@/lib/types'
import { AppHeader } from './AppHeader'
import { buttonOutline, buttonPrimary, checkedLabel, countLabel, Dot, Eyebrow, greeting, Page } from './ui'

// How many "still fetching" items show before "View all".
const PREVIEW_COUNT = 5

export interface Summary {
    upload: Upload
    matches: number
    newMatches: number
    possible: number
}

export function SearchesView({ summaries }: { summaries: Summary[] }) {
    const [showAll, setShowAll] = useState(false)

    const found = summaries
        .filter(s => s.matches > 0)
        .sort((a, b) => b.newMatches - a.newMatches || b.matches - a.matches)
    const fetching = summaries.filter(s => s.matches === 0)
    const lastChecked = summaries
        .map(s => s.upload.last_checked_at)
        .filter((t): t is string => !!t)
        .sort()
        .at(-1)
    const label = checkedLabel(lastChecked)
    const visible = showAll || found.length === 0 ? fetching : fetching.slice(0, PREVIEW_COUNT)

    return (
        <>
            <AppHeader />
            <Page>
                {label && <Eyebrow>{label}</Eyebrow>}
                <h1 className="mt-3 font-serif text-4xl font-medium leading-[1.1] tracking-[-0.02em] sm:text-[56px]">
                    {greeting()}{' '}
                    {summaries.length === 0 ? (
                        <>What are you <em>looking for?</em></>
                    ) : found.length > 0 ? (
                        <><em>{countLabel(found.length, 'search', 'searches')}</em> turned something up.</>
                    ) : (
                        <>Still fetching <em>{countLabel(fetching.length, 'search', 'searches')}</em>.</>
                    )}
                </h1>

                {summaries.length === 0 && (
                    <div className="mt-10 max-w-xl rounded-2xl border border-line bg-white p-8">
                        <p className="text-[15px] text-muted">
                            Upload a photo of something you&rsquo;re trying to find. Fetch checks the web for it every day and
                            emails you the moment it turns up.
                        </p>
                        <Link href="/" className={`${buttonPrimary} mt-6`}>Start a search</Link>
                    </div>
                )}

                {found.length > 0 && (
                    <ul className="mt-10 grid gap-6 lg:grid-cols-2">
                        {found.map(({ upload, matches, newMatches }) => (
                            <li key={upload.id} className="flex gap-6 rounded-2xl border border-line bg-white p-4">
                                <Link href={`/uploads/${upload.id}`} className="shrink-0">
                                    <img
                                        src={upload.image_url}
                                        alt=""
                                        className="size-24 rounded-xl bg-[#ece8e1] object-cover sm:size-[154px]"
                                    />
                                </Link>
                                <div className="min-w-0 py-2 sm:py-3">
                                    <h2 className="line-clamp-2 font-serif text-xl font-medium leading-snug tracking-[-0.01em] sm:text-2xl">
                                        <Link href={`/uploads/${upload.id}`}>{upload.description || 'Untitled item'}</Link>
                                    </h2>
                                    <p className="mt-2 flex items-center gap-2 text-[15px] font-medium">
                                        <Dot />
                                        <span>
                                            {countLabel(matches, 'match', 'matches')}
                                            {newMatches > 0 && ` · ${newMatches} new`}
                                            {upload.status === 'paused' && <span className="font-normal text-muted"> · paused</span>}
                                        </span>
                                    </p>
                                    <Link href={`/uploads/${upload.id}`} className={`${buttonOutline} mt-4`}>
                                        See matches <span aria-hidden>→</span>
                                    </Link>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}

                {fetching.length > 0 && (
                    <section className={found.length > 0 ? 'mt-20' : 'mt-12'}>
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h2 className="font-serif text-[34px] font-medium leading-tight tracking-[-0.015em]">
                                    Still fetching <em className="text-muted">{fetching.length}</em>
                                </h2>
                                <p className="mt-1 text-[17px] text-muted">Nothing yet. We&rsquo;ll email you the moment one turns up.</p>
                            </div>
                            {found.length > 0 && fetching.length > PREVIEW_COUNT && (
                                <button
                                    onClick={() => setShowAll(!showAll)}
                                    className="shrink-0 pt-3 text-[15px] font-medium text-muted underline underline-offset-4 hover:text-ink"
                                >
                                    {showAll ? 'Show less' : 'View all'}
                                </button>
                            )}
                        </div>
                        <ul className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5">
                            {visible.map(({ upload, possible }) => (
                                <li key={upload.id}>
                                    <Link href={`/uploads/${upload.id}`} className="group block">
                                        <div className="aspect-square overflow-hidden rounded-2xl bg-[#ece8e1]">
                                            <img
                                                src={upload.image_url}
                                                alt=""
                                                className={`size-full object-cover transition duration-300 group-hover:scale-[1.03] ${upload.status === 'paused' ? 'opacity-50 grayscale' : ''}`}
                                            />
                                        </div>
                                        <p className="mt-3 line-clamp-2 text-[15px] font-medium leading-snug">
                                            {upload.description || 'Untitled item'}
                                        </p>
                                        {(possible > 0 || upload.status === 'paused') && (
                                            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                                                {upload.status === 'paused'
                                                    ? 'Paused'
                                                    : <><Dot hollow /> {countLabel(possible, 'possible match', 'possible matches')}</>}
                                            </p>
                                        )}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </Page>
        </>
    )
}
