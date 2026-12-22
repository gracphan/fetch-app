import { describe, expect, it, vi } from 'vitest'
import { APP_EMBED_VARIANT, cosineSimilarity, embedUpload, embedVariant, getBothEmbeddings, getEmbedding, getTextEmbedding } from '../lib/embedding'

function mockFetch(body: unknown, status = 200) {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
}

describe('cosineSimilarity', () => {
    it('is 1 for the same direction, 0 for orthogonal, -1 for opposite', () => {
        expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1)
        expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0)
        expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1)
    })

    it('throws when embedding sizes differ', () => {
        expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow(/sizes differ/)
    })
})

describe('getEmbedding', () => {
    it('returns the embedding and leaves background removal on by default', async () => {
        const fetchMock = mockFetch({ embedding: [0.1, 0.2], remove_bg: true })
        await expect(getEmbedding('https://img.example/a.jpg?x=1&y=2')).resolves.toEqual([0.1, 0.2])

        const url = new URL(String(fetchMock.mock.calls[0][0]))
        expect(url.searchParams.get('image_url')).toBe('https://img.example/a.jpg?x=1&y=2')
        expect(url.searchParams.has('remove_bg')).toBe(false)
    })

    it('asks for remove_bg=false when background removal is off', async () => {
        const fetchMock = mockFetch({ embedding: [1], remove_bg: false })
        await getEmbedding('https://img.example/a.jpg', { removeBackground: false })
        const url = new URL(String(fetchMock.mock.calls[0][0]))
        expect(url.searchParams.get('remove_bg')).toBe('false')
    })

    it('fails loudly if the service ignores remove_bg=false', async () => {
        mockFetch({ embedding: [1] }) // old service: no remove_bg echo
        await expect(getEmbedding('https://img.example/a.jpg', { removeBackground: false }))
            .rejects.toThrow(/ignored remove_bg/)
    })

    it('throws on an error response', async () => {
        mockFetch({ detail: 'boom' }, 500)
        await expect(getEmbedding('https://img.example/a.jpg')).rejects.toThrow(/500/)
    })

    it('throws when the response has no embedding', async () => {
        mockFetch({ dim: 0 })
        await expect(getEmbedding('https://img.example/a.jpg')).rejects.toThrow(/no embedding/)
    })

    it('asks for DINOv2 only when requested, and leaves CLIP as the default', async () => {
        const fetchMock = mockFetch({ embedding: [1], model: 'dinov2' })
        await getEmbedding('https://img.example/a.jpg', { model: 'dinov2' })
        await getEmbedding('https://img.example/a.jpg', { model: 'clip' })
        const urls = fetchMock.mock.calls.map(c => new URL(String(c[0])))
        expect(urls[0].searchParams.get('model')).toBe('dinov2')
        expect(urls[1].searchParams.has('model')).toBe(false)
    })

    it('fails loudly if the service ignores model=dinov2', async () => {
        mockFetch({ embedding: [1] }) // old service: no model echo
        await expect(getEmbedding('https://img.example/a.jpg', { model: 'dinov2' })).rejects.toThrow(/ignored model/)
    })
})

describe('getTextEmbedding', () => {
    it('calls /embed_text with the text', async () => {
        const fetchMock = mockFetch({ embedding: [0.3, 0.4] })
        await expect(getTextEmbedding('cream puffer jacket')).resolves.toEqual([0.3, 0.4])
        const url = new URL(String(fetchMock.mock.calls[0][0]))
        expect(url.pathname).toBe('/embed_text')
        expect(url.searchParams.get('text')).toBe('cream puffer jacket')
    })

    it('explains when the service has no text endpoint yet', async () => {
        mockFetch({ detail: 'Not Found' }, 404)
        await expect(getTextEmbedding('x')).rejects.toThrow(/Deploy the updated Space/)
    })
})

describe('embedVariant', () => {
    it('names how an embedding was made, for the cache key', () => {
        expect(embedVariant({})).toBe('clip:bg')
        expect(embedVariant({ model: 'clip', removeBackground: false })).toBe('clip:raw')
        expect(embedVariant({ model: 'dinov2', removeBackground: true })).toBe('dinov2:bg')
        expect(APP_EMBED_VARIANT).toBe('clip:bg')
    })
})

describe('getBothEmbeddings', () => {
    it('gets both models from one request, with background removal on', async () => {
        const fetchMock = mockFetch({ clip: [1, 0], dinov2: [0, 1], remove_bg: true })
        await expect(getBothEmbeddings('https://img.example/a.jpg')).resolves.toEqual({ clip: [1, 0], dinov2: [0, 1] })
        expect(fetchMock).toHaveBeenCalledOnce()
        const url = new URL(String(fetchMock.mock.calls[0][0]))
        expect(url.pathname).toBe('/embed_both')
        expect(url.searchParams.has('remove_bg')).toBe(false)
    })

    it('says to deploy the Space when the endpoint is missing', async () => {
        mockFetch({ detail: 'Not Found' }, 404)
        await expect(getBothEmbeddings('https://img.example/a.jpg')).rejects.toThrow(/Deploy the updated Space/)
    })
})

describe('embedUpload', () => {
    it('falls back to CLIP alone when the Space has no /embed_both yet', async () => {
        const fetchMock = vi.fn<typeof fetch>(async input =>
            String(input).includes('/embed_both')
                ? new Response('{}', { status: 404 })
                : new Response(JSON.stringify({ embedding: [1, 0], remove_bg: true }))
        )
        vi.stubGlobal('fetch', fetchMock)
        await expect(embedUpload('https://img.example/a.jpg')).resolves.toEqual({ clip: [1, 0], dinov2: null })
    })

    it('does not fall back for other errors', async () => {
        mockFetch({}, 500)
        await expect(embedUpload('https://img.example/a.jpg')).rejects.toThrow(/500/)
    })
})
