import { beforeEach, describe, expect, it, vi } from 'vitest'
import { scoreCombinedWithCache, scoreWithCache } from '../lib/cachedScoring'
import { getBothEmbeddings, getEmbedding } from '../lib/embedding'
import type { EmbeddingStore } from '../lib/embeddingStore'

vi.mock('../lib/embedding', async importOriginal => ({
    ...(await importOriginal<typeof import('../lib/embedding')>()),
    getEmbedding: vi.fn(),
    getBothEmbeddings: vi.fn(),
}))

const candidate = (n: number) => ({ title: `Item ${n}`, link: `https://shop.example/${n}`, image: `https://img.example/${n}.jpg` })
const UPLOAD = [1, 0]

function memoryStore(initial: Record<string, number[]> = {}) {
    const rows = new Map(Object.entries(initial))
    const store: EmbeddingStore = {
        getMany: vi.fn(async (urls: string[]) => new Map(urls.filter(u => rows.has(u)).map(u => [u, rows.get(u)!] as const))),
        saveMany: vi.fn(async entries => { for (const [u, e] of entries) rows.set(u, e) }),
        touch: vi.fn(async () => {}),
    }
    return { store, rows }
}

beforeEach(() => {
    vi.mocked(getEmbedding).mockResolvedValue([1, 0])
})

describe('scoreWithCache', () => {
    it('embeds every candidate when there is no store, like before', async () => {
        const { found, cache } = await scoreWithCache(UPLOAD, [candidate(1), candidate(2)])
        expect(getEmbedding).toHaveBeenCalledTimes(2)
        expect(found).toHaveLength(2)
        expect(cache).toEqual({ hits: 0, misses: 2 })
    })

    it('uses cached embeddings and only embeds new listings', async () => {
        const { store } = memoryStore({ 'https://img.example/1.jpg': [1, 0] })

        const { found, cache } = await scoreWithCache(UPLOAD, [candidate(1), candidate(2)], store)

        expect(getEmbedding).toHaveBeenCalledTimes(1)
        expect(getEmbedding).toHaveBeenCalledWith('https://img.example/2.jpg', expect.anything())
        expect(found).toHaveLength(2)
        expect(cache).toEqual({ hits: 1, misses: 1 })
        expect(store.saveMany).toHaveBeenCalledWith([['https://img.example/2.jpg', [1, 0]]])
        expect(store.touch).toHaveBeenCalledWith(['https://img.example/1.jpg'])
    })

    it('needs no embedding calls the second time', async () => {
        const { store } = memoryStore()
        await scoreWithCache(UPLOAD, [candidate(1), candidate(2)], store)
        vi.mocked(getEmbedding).mockClear()

        const { cache } = await scoreWithCache(UPLOAD, [candidate(1), candidate(2)], store)

        expect(getEmbedding).not.toHaveBeenCalled()
        expect(cache).toEqual({ hits: 2, misses: 0 })
    })

    it('still scores everything when the cache is down', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const store: EmbeddingStore = {
            getMany: vi.fn(async () => { throw new Error('db down') }),
            saveMany: vi.fn(async () => { throw new Error('db down') }),
            touch: vi.fn(async () => {}),
        }

        const { found, cache } = await scoreWithCache(UPLOAD, [candidate(1), candidate(2)], store)

        expect(found).toHaveLength(2)
        expect(cache).toEqual({ hits: 0, misses: 2 })
    })

    it('does not cache images that failed to embed', async () => {
        vi.mocked(getEmbedding).mockRejectedValueOnce(new Error('403'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { store, rows } = memoryStore()

        const result = await scoreWithCache(UPLOAD, [candidate(1), candidate(2)], store)

        expect(rows.size).toBe(1)
        expect(result).toMatchObject({ attempted: 2, failed: 1 })
    })
})

describe('scoreCombinedWithCache', () => {
    const BOTH = { clip: [1, 0], dinov2: [1, 0] }

    beforeEach(() => {
        vi.mocked(getBothEmbeddings).mockResolvedValue({ clip: [1, 0], dinov2: [1, 0] })
    })

    it('makes one request per new listing and caches both embeddings', async () => {
        const clip = memoryStore()
        const dinov2 = memoryStore()

        const { found, cache } = await scoreCombinedWithCache(BOTH, [candidate(1), candidate(2)], { clip: clip.store, dinov2: dinov2.store })

        expect(getBothEmbeddings).toHaveBeenCalledTimes(2)
        expect(getEmbedding).not.toHaveBeenCalled()
        expect(found.map(m => m.tier)).toEqual(['strong', 'strong'])
        expect(cache).toEqual({ hits: 0, misses: 2 })
        expect(clip.rows.size).toBe(2)
        expect(dinov2.rows.size).toBe(2)
    })

    it('counts listings that failed to embed', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.mocked(getBothEmbeddings).mockRejectedValueOnce(new Error('503'))

        const result = await scoreCombinedWithCache(BOTH, [candidate(1), candidate(2)])

        expect(result).toMatchObject({ attempted: 2, failed: 1 })
        expect(result.found).toHaveLength(1)
    })

    it('counts a hit only when both models are cached', async () => {
        const clip = memoryStore({ 'https://img.example/1.jpg': [1, 0], 'https://img.example/2.jpg': [1, 0] })
        const dinov2 = memoryStore({ 'https://img.example/1.jpg': [1, 0] })

        const { cache } = await scoreCombinedWithCache(BOTH, [candidate(1), candidate(2)], { clip: clip.store, dinov2: dinov2.store })

        expect(getBothEmbeddings).toHaveBeenCalledOnce()
        expect(getBothEmbeddings).toHaveBeenCalledWith('https://img.example/2.jpg', true)
        expect(cache).toEqual({ hits: 1, misses: 1 })
        expect(clip.store.touch).toHaveBeenCalledWith(['https://img.example/1.jpg'])
    })

    it('still scores everything when the cache is down', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const broken: EmbeddingStore = {
            getMany: vi.fn(async () => { throw new Error('db down') }),
            saveMany: vi.fn(async () => { throw new Error('db down') }),
            touch: vi.fn(async () => {}),
        }

        const { found } = await scoreCombinedWithCache(BOTH, [candidate(1)], { clip: broken, dinov2: broken })

        expect(found).toHaveLength(1)
    })
})
