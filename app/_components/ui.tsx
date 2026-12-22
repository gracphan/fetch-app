// Small shared pieces of UI.

import type { ReactNode } from 'react'

export function Page({ children, width = 'max-w-7xl' }: { children: ReactNode; width?: string }) {
    return <main className={`mx-auto w-full ${width} flex-1 px-6 pb-20 pt-14 sm:px-10`}>{children}</main>
}

export function Spinner({ className = 'size-4' }: { className?: string }) {
    return (
        <span
            aria-hidden
            className={`${className} inline-block animate-spin rounded-full border-2 border-current border-r-transparent`}
        />
    )
}

export function LoadingPage() {
    return (
        <div className="flex flex-1 items-center justify-center py-32 text-muted">
            <Spinner className="size-6" />
        </div>
    )
}

// Small uppercase label above a heading, like "CHECKED THIS MORNING".
export function Eyebrow({ children }: { children: ReactNode }) {
    return <p className="text-sm font-semibold uppercase tracking-[0.08em] text-coral-dark">{children}</p>
}

export function Dot({ hollow = false }: { hollow?: boolean }) {
    return hollow
        ? <span aria-hidden className="inline-block size-2 shrink-0 rounded-full border border-muted" />
        : <span aria-hidden className="inline-block size-2 shrink-0 rounded-full bg-coral" />
}

export const buttonPrimary =
    'inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-[15px] font-medium text-white transition hover:bg-black/80 disabled:opacity-60'
export const buttonOutline =
    'inline-flex items-center justify-center gap-1.5 rounded-full border border-ink/80 bg-white px-4 py-2 text-[15px] font-medium text-ink transition hover:bg-ink hover:text-white disabled:opacity-60'
export const buttonQuiet =
    'inline-flex items-center justify-center rounded-full px-4 py-2 text-[15px] text-muted transition hover:bg-black/5 hover:text-ink'

export const inputClass =
    'w-full rounded-xl border border-line bg-white px-4 py-3 text-[15px] outline-none transition placeholder:text-muted/60 focus:border-ink/40 focus:ring-4 focus:ring-ink/5'

export function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function partOfDay(date: Date) {
    const h = date.getHours()
    return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}

export function greeting(now = new Date()) {
    return `Good ${partOfDay(now)}.`
}

// "Checked this morning", "Checked yesterday", "Checked Dec 18".
export function checkedLabel(iso: string | null | undefined, now = new Date()) {
    if (!iso) return null
    const at = new Date(iso)
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const daysAgo = Math.round((day(now) - day(at)) / 86_400_000)
    if (daysAgo <= 0) return partOfDay(at) === 'evening' ? 'Checked this evening' : `Checked this ${partOfDay(at)}`
    if (daysAgo === 1) return 'Checked yesterday'
    return `Checked ${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

export function countLabel(n: number, one: string, many: string) {
    return `${n} ${n === 1 ? one : many}`
}
