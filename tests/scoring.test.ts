import { describe, expect, it, vi } from 'vitest'
import { classifyMatch, MAX_CANDIDATES, parseEmbedding, scoreCandidates, scoreCandidatesCombined, sourceOf, type LensResult } from '../lib/scoring'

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

describe('classifyMatch', () => {
    it('emails only when both models agree', () => {
        expect(classifyMatch(0.9, 0.8)).toBe('strong')
        expect(classifyMatch(0.83, 0.74)).toBe('strong')
    })

    it('shows a lookalike CLIP likes but DINOv2 does not as possible', () => {
        // The porch goose: CLIP 0.97, DINOv2 0.84 is strong; a dress at CLIP 0.94, DINOv2 0.65 is not.
        expect(classifyMatch(0.94, 0.65)).toBe('possible')
    })

    it('shows a match only DINOv2 is fairly sure of as possible', () => {
        expect(classifyMatch(0.7, 0.72)).toBe('possible')
    })

    it('hides what neither model is sure of', () => {
        expect(classifyMatch(0.84, 0.69)).toBeNull()
        expect(classifyMatch(0.5, 0.2)).toBeNull()
    })

    it('uses the CLIP-only rule for uploads without a DINOv2 embedding', () => {
        expect(classifyMatch(0.86, null)).toBe('strong')
        expect(classifyMatch(0.85, null)).toBeNull()
    })
})

describe('scoreCandidatesCombined', () => {
    // 2D vectors at a chosen angle give an exact cosine similarity.
    const at = (sim: number) => [sim, Math.sqrt(1 - sim * sim)]
    const upload = { clip: [1, 0], dinov2: [1, 0] }

    it('scores with both models and labels each tier', async () => {
        const listings: Record<string, { clip: number[]; dinov2: number[] }> = {
            'https://img.example/1.jpg': { clip: at(0.9), dinov2: at(0.8) },  // strong
            'https://img.example/2.jpg': { clip: at(0.94), dinov2: at(0.6) }, // possible
            'https://img.example/3.jpg': { clip: at(0.6), dinov2: at(0.3) },  // hidden
        }
        const result = await scoreCandidatesCombined(upload, [candidate(1), candidate(2), candidate(3)], async url => listings[url])

        expect(result.map(m => m.tier)).toEqual(['strong', 'possible'])
        expect(result[0].similarity).toBeCloseTo(0.9)
        expect(result[0].dino_similarity).toBeCloseTo(0.8)
    })

    it('skips listings that fail to embed', async () => {
        const result = await scoreCandidatesCombined(upload, [candidate(1)], async () => { throw new Error('403') })
        expect(result).toEqual([])
    })
})
