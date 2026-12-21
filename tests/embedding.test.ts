import { describe, expect, it, vi } from 'vitest'
import { cosineSimilarity, getEmbedding } from '../lib/embedding'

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
})
