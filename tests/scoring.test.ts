import { describe, expect, it, vi } from 'vitest'
import { MAX_CANDIDATES, parseEmbedding, scoreCandidates, sourceOf, type LensResult } from '../lib/scoring'

const UPLOAD = [1, 0]
const SAME = [1, 0] // similarity 1
const DIFFERENT = [0, 1] // similarity 0

const candidate = (n: number, extra: Partial<LensResult> = {}): LensResult => ({
    title: `Listing ${n}`,
    link: `https://www.shop.example/item/${n}`,
    image: `https://img.example/${n}.jpg`,
    ...extra,
})

describe('scoreCandidates', () => {
    it('keeps candidates above the threshold and builds match rows', async () => {
        const embed = vi.fn(async (url: string) => (url.endsWith('/1.jpg') ? SAME : DIFFERENT))
        const result = await scoreCandidates(UPLOAD, [candidate(1), candidate(2)], embed)
        expect(result).toEqual([{
            title: 'Listing 1',
            listing_url: 'https://www.shop.example/item/1',
            image_url: 'https://img.example/1.jpg',
            similarity: 1,
            source: 'shop.example',
        }])
    })

    it('drops a score exactly equal to the threshold', async () => {
        const result = await scoreCandidates(UPLOAD, [candidate(1)], async () => SAME, 1)
        expect(result).toEqual([])
    })

    it('only scores the top candidates', async () => {
        const embed = vi.fn(async () => SAME)
        const many = Array.from({ length: MAX_CANDIDATES + 5 }, (_, i) => candidate(i))
        const result = await scoreCandidates(UPLOAD, many, embed)
        expect(embed).toHaveBeenCalledTimes(MAX_CANDIDATES)
        expect(result).toHaveLength(MAX_CANDIDATES)
    })

    it('skips images that fail to embed instead of failing the search', async () => {
        const embed = vi.fn(async (url: string) => {
            if (url.endsWith('/2.jpg')) throw new Error('404')
            return SAME
        })
        const result = await scoreCandidates(UPLOAD, [candidate(1), candidate(2), candidate(3)], embed)
        expect(result.map(m => m.title)).toEqual(['Listing 1', 'Listing 3'])
    })

    it('skips candidates with no link or image', async () => {
        const embed = vi.fn(async () => SAME)
        const result = await scoreCandidates(
            UPLOAD,
            [candidate(1, { link: undefined }), candidate(2, { image: undefined }), candidate(3)],
            embed
        )
        expect(result.map(m => m.title)).toEqual(['Listing 3'])
        expect(embed).toHaveBeenCalledTimes(1)
    })
})

describe('parseEmbedding', () => {
    it('accepts arrays and pgvector strings', () => {
        expect(parseEmbedding([0.5, 1])).toEqual([0.5, 1])
        expect(parseEmbedding('[0.5,1]')).toEqual([0.5, 1])
    })

    it('throws when the upload has no embedding', () => {
        expect(() => parseEmbedding(null)).toThrow(/no embedding/)
    })
})

describe('sourceOf', () => {
    it('returns the hostname without www', () => {
        expect(sourceOf('https://www.ebay.com/itm/1')).toBe('ebay.com')
        expect(sourceOf('https://shop.example/x')).toBe('shop.example')
    })

    it('returns "unknown" for a bad URL', () => {
        expect(sourceOf('not a url')).toBe('unknown')
    })
})
