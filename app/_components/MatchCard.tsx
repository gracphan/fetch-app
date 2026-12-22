'use client'

import type { Match } from '@/lib/types'

function domainOf(match: Match) {
    try {
        return new URL(match.listing_url).hostname.replace(/^www\./, '')
    } catch {
        return match.source || match.listing_url
    }
}

interface Props {
    match: Match
    isNew?: boolean
    dismissed?: boolean
    onConfirm?: () => void
    onReject?: () => void
    onRestore?: () => void
}

const small = 'rounded-full px-3.5 py-1.5 text-sm font-medium transition'

export function MatchCard({ match, isNew = false, dismissed = false, onConfirm, onReject, onRestore }: Props) {
    const scores = [
        `CLIP ${Math.round(match.similarity * 100)}%`,
        match.dino_similarity != null ? `DINOv2 ${Math.round(match.dino_similarity * 100)}%` : null,
    ].filter(Boolean).join(' · ')

    return (
        <article className={`group flex flex-col ${dismissed ? 'opacity-55' : ''}`}>
            <a href={match.listing_url} target="_blank" rel="noopener noreferrer" title={scores} className="block">
                <div
                    className={`relative aspect-square overflow-hidden rounded-2xl bg-[#ece8e1] ${
                        match.confirmed ? 'ring-2 ring-coral ring-offset-4 ring-offset-paper' : ''
                    }`}
                >
                    <img
                        src={match.image_url}
                        alt=""
                        loading="lazy"
                        className={`size-full object-cover transition duration-300 group-hover:scale-[1.03] ${dismissed ? 'grayscale' : ''}`}
                    />
                    {match.confirmed ? (
                        <span className="absolute left-3 top-3 rounded-full bg-coral px-3 py-1 text-xs font-semibold text-white">
                            ✓ This is it
                        </span>
                    ) : isNew && (
                        <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink">
                            <span className="size-1.5 rounded-full bg-coral" /> New
                        </span>
                    )}
                </div>
                <p className="mt-3 truncate text-sm text-muted">{domainOf(match)}</p>
                <h3 className="mt-0.5 line-clamp-2 text-[15px] font-medium leading-snug">{match.title || 'Untitled listing'}</h3>
            </a>

            <div className="mt-3 flex gap-2">
                {dismissed ? (
                    <button onClick={onRestore} className={`${small} border border-line bg-white text-ink hover:border-ink/40`}>
                        Restore
                    </button>
                ) : (
                    <>
                        <button
                            onClick={onConfirm}
                            title={match.confirmed ? 'Undo' : 'This is the item I was looking for'}
                            className={`${small} ${
                                match.confirmed
                                    ? 'bg-coral text-white hover:bg-coral-dark'
                                    : 'border border-ink/80 bg-white text-ink hover:bg-ink hover:text-white'
                            }`}
                        >
                            {match.confirmed ? 'Undo' : 'This is it!'}
                        </button>
                        <button onClick={onReject} title="Not a match" className={`${small} text-muted hover:bg-black/5 hover:text-ink`}>
                            Not it
                        </button>
                    </>
                )}
            </div>
        </article>
    )
}
