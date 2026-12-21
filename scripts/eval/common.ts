// Shared types, file layout and embedding cache for the eval scripts.
//
// eval/data/<upload_id>.json   one labeled upload: its photo + top Lens candidates
// eval/cache/embeddings-*.json embeddings by image URL, so reruns are free
// eval/results/*.json          one file per run of eval:run / eval:bench
//
// eval/ is git-ignored: it holds users' photos (URLs) and listing data.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getEmbedding } from '../../lib/embedding'

export const EVAL_DIR = join(process.cwd(), 'eval')
export const DATA_DIR = join(EVAL_DIR, 'data')
export const CACHE_DIR = join(EVAL_DIR, 'cache')
export const RESULTS_DIR = join(EVAL_DIR, 'results')

export type Label = 'match' | 'not_match' | null

// Embedding variants we compare. bg_removed is what production uses.
export type Mode = 'bg_removed' | 'raw'
export const MODES: Mode[] = ['bg_removed', 'raw']

export interface Candidate {
    position: number // rank in the Google Lens results, 1 = first
    title: string
    link: string
    image: string
    label: Label
}

export interface EvalUpload {
    upload_id: string
    image_url: string
    description: string | null
    collected_at: string
    candidates: Candidate[]
}

const ID_RE = /^[A-Za-z0-9-]+$/

export function uploadPath(uploadId: string): string {
    if (!ID_RE.test(uploadId)) throw new Error(`Invalid upload id: ${uploadId}`)
    return join(DATA_DIR, `${uploadId}.json`)
}

export function loadUpload(uploadId: string): EvalUpload | null {
    const path = uploadPath(uploadId)
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
}

export function loadDataset(): EvalUpload[] {
    if (!existsSync(DATA_DIR)) return []
    return readdirSync(DATA_DIR)
        .filter(f => f.endsWith('.json'))
        .sort()
        .map(f => JSON.parse(readFileSync(join(DATA_DIR, f), 'utf8')))
}

export function saveUpload(upload: EvalUpload): void {
    mkdirSync(DATA_DIR, { recursive: true })
    writeFileSync(uploadPath(upload.upload_id), JSON.stringify(upload, null, 2) + '\n')
}

export function saveResults(kind: string, results: unknown): string {
    mkdirSync(RESULTS_DIR, { recursive: true })
    const path = join(RESULTS_DIR, `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(path, JSON.stringify(results, null, 2) + '\n')
    return path
}

// Runs fn over items with at most `limit` in flight at once.
export async function mapLimit<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    const results = new Array<R>(items.length)
    let next = 0
    async function worker() {
        while (next < items.length) {
            const i = next++
            results[i] = await fn(items[i], i)
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
    return results
}

// Embeddings by image URL for one mode. null means the image failed to embed
// (dead link, blocked download...). Use --retry-failed to try those again.
export class EmbeddingCache {
    private readonly path: string
    private readonly map: Record<string, number[] | null>

    constructor(readonly mode: Mode) {
        this.path = join(CACHE_DIR, `embeddings-${mode}.json`)
        this.map = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : {}
    }

    get(url: string): number[] | null {
        return this.map[url] ?? null
    }

    forgetFailures(): void {
        for (const url of Object.keys(this.map)) if (this.map[url] === null) delete this.map[url]
    }

    async ensure(urls: string[], concurrency = 4): Promise<{ fetched: number; failed: number }> {
        const missing = [...new Set(urls)].filter(url => !(url in this.map))
        let done = 0
        let failed = 0
        await mapLimit(missing, concurrency, async url => {
            try {
                this.map[url] = await getEmbedding(url, { removeBackground: this.mode === 'bg_removed' })
            } catch (err) {
                // A service that ignores remove_bg would poison the cache: stop.
                if (err instanceof Error && err.message.includes('ignored remove_bg')) throw err
                this.map[url] = null
                failed++
            }
            done++
            if (done % 10 === 0 || done === missing.length) {
                process.stdout.write(`  ${this.mode}: embedded ${done}/${missing.length}\r`)
                this.save()
            }
        })
        if (missing.length > 0) process.stdout.write('\n')
        this.save()
        return { fetched: missing.length, failed }
    }

    private save(): void {
        mkdirSync(CACHE_DIR, { recursive: true })
        writeFileSync(this.path, JSON.stringify(this.map))
    }
}
