import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkUpload, type UploadRow } from '../lib/matching'
import { searchGoogleLens } from '../lib/lens'
import { getBothEmbeddings, getEmbedding } from '../lib/embedding'
import { sendMatchEmail } from '../lib/sendgrid'

vi.mock('../lib/lens', () => ({ searchGoogleLens: vi.fn() }))
vi.mock('../lib/sendgrid', () => ({ sendMatchEmail: vi.fn() }))
vi.mock('../lib/embedding', async importOriginal => ({
    ...(await importOriginal<typeof import('../lib/embedding')>()),
    getEmbedding: vi.fn(),
    getBothEmbeddings: vi.fn(),
}))

const upload: UploadRow = {
    id: 'upload-1',
    email: 'someone@example.com',
    image_url: 'https://img.example/upload.jpg',
    description: 'pink pig',
    embedding: [1, 0],
}

const lens = (n: number) => ({ title: `Pig ${n}`, link: `https://shop.example/${n}`, image: `https://img.example/${n}.jpg` })
const row = (n: number) => ({
    title: `Pig ${n}`,
    listing_url: `https://shop.example/${n}`,
    image_url: `https://img.example/${n}.jpg`,
    similarity: 1,
    source: 'shop.example',
})

const missingColumn = { data: null, error: { code: '42703', message: 'column matches.emailed_at does not exist' } }

// Fake Supabase client: from('matches').upsert(...).select(...) resolves to `result`,
// and the query for matches not emailed yet resolves to `unsent`. By default
// the emailed_at column doesn't exist, so only new matches are emailed.
function fakeSupabase(result: { data: unknown; error: unknown }, unsent: { data: unknown; error: unknown } = missingColumn) {
    const select = vi.fn(async () => result)
    const upsert = vi.fn((...args: unknown[]) => { void args; return { select } })
    const eq = vi.fn(async () => ({ error: null }))
    const markEmailed = vi.fn(async (...args: unknown[]) => { void args; return { error: null as { message: string } | null } })
    const is = vi.fn(async () => unsent)
    const unsentQuery = { eq: vi.fn(() => unsentQuery), is }
    const update = vi.fn((...args: unknown[]) => { void args; return { eq, in: markEmailed } })
    const client = { from: vi.fn(() => ({ upsert, update, select: () => unsentQuery })) } as unknown as SupabaseClient
    return { client, upsert, update, markEmailed, unsentQuery }
}

beforeEach(() => {
    // Listings 1-3 look the same as the upload; 9 doesn't.
    vi.mocked(getEmbedding).mockImplementation(async url => (url.endsWith('/9.jpg') ? [0, 1] : [1, 0]))
})

describe('checkUpload', () => {
    it('emails only the listings that were newly saved', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1), lens(2), lens(9)])
        // The database already had listing 2, so only listing 1 comes back as inserted.
        const { client, upsert } = fakeSupabase({ data: [row(1)], error: null })

        const result = await checkUpload(client, upload)

        expect(upsert).toHaveBeenCalledWith(
            [{ upload_id: 'upload-1', ...row(1) }, { upload_id: 'upload-1', ...row(2) }],
            { onConflict: 'upload_id,listing_url', ignoreDuplicates: true }
        )
        expect(sendMatchEmail).toHaveBeenCalledOnce()
        expect(sendMatchEmail).toHaveBeenCalledWith(upload.email, upload.image_url, 'pink pig', [row(1)])
        expect(result.newMatches).toEqual([row(1)])
        expect(result.found).toHaveLength(2)
        expect(result.totalChecked).toBe(3)
    })

    it('sends no email when every match was already saved', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
        const { client } = fakeSupabase({ data: [], error: null })

        const result = await checkUpload(client, upload)

        expect(sendMatchEmail).not.toHaveBeenCalled()
        expect(result.newMatches).toEqual([])
    })

    it('does not touch the database when nothing is similar enough', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(9)])
        const { client, upsert } = fakeSupabase({ data: [], error: null })

        await checkUpload(client, upload)

        expect(upsert).not.toHaveBeenCalled()
        expect(sendMatchEmail).not.toHaveBeenCalled()
    })

    it('saves a listing once when Lens returns it twice', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1), lens(1)])
        const { client, upsert } = fakeSupabase({ data: [row(1)], error: null })

        await checkUpload(client, upload)

        expect(vi.mocked(upsert).mock.calls[0]).toEqual([
            [{ upload_id: 'upload-1', ...row(1) }],
            expect.anything(),
        ])
    })

    it('throws when saving fails, and sends no email', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
        const { client } = fakeSupabase({ data: null, error: { message: 'permission denied' } })

        await expect(checkUpload(client, upload)).rejects.toThrow(/permission denied/)
        expect(sendMatchEmail).not.toHaveBeenCalled()
    })

    it('still succeeds when the email fails to send', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
        vi.mocked(sendMatchEmail).mockRejectedValue(new Error('SendGrid down'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { client } = fakeSupabase({ data: [row(1)], error: null })

        await expect(checkUpload(client, upload)).resolves.toMatchObject({ newMatches: [row(1)] })
    })

    describe('with the emailed_at column', () => {
        const unsentRow = (n: number, tier?: string) => ({ id: `m${n}`, ...row(n), ...(tier && { tier }) })

        it('emails unsent matches from earlier runs, then marks them as emailed', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
            // Nothing newly inserted, but listing 1's email failed last time.
            const { client, markEmailed, unsentQuery } = fakeSupabase({ data: [], error: null }, { data: [unsentRow(1)], error: null })

            const result = await checkUpload(client, upload)

            expect(sendMatchEmail).toHaveBeenCalledExactlyOnceWith(upload.email, upload.image_url, 'pink pig', [unsentRow(1)])
            expect(markEmailed).toHaveBeenCalledWith('id', ['m1'])
            expect(unsentQuery.eq).toHaveBeenCalledWith('upload_id', 'upload-1')
            expect(unsentQuery.eq).toHaveBeenCalledWith('rejected', false)
            expect(result.emailed).toBe(1)
        })

        it('leaves matches unsent when the email fails', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
            vi.mocked(sendMatchEmail).mockRejectedValueOnce(new Error('SendGrid down'))
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const { client, markEmailed } = fakeSupabase({ data: [row(1)], error: null }, { data: [unsentRow(1)], error: null })

            const result = await checkUpload(client, upload)

            expect(markEmailed).not.toHaveBeenCalled()
            expect(result.emailed).toBe(0)
        })

        it('never emails possible matches, even in clip mode', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([])
            const { client, markEmailed } = fakeSupabase({ data: [], error: null }, { data: [unsentRow(1, 'possible')], error: null })

            await checkUpload(client, upload)

            expect(sendMatchEmail).not.toHaveBeenCalled()
            expect(markEmailed).not.toHaveBeenCalled()
        })

        it('sends nothing when unsent matches cannot be loaded, leaving them for next time', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const { client } = fakeSupabase({ data: [row(1)], error: null }, { data: null, error: { code: '57014', message: 'timeout' } })

            await expect(checkUpload(client, upload)).resolves.toMatchObject({ newMatches: [row(1)], emailed: 0 })
            expect(sendMatchEmail).not.toHaveBeenCalled()
        })
    })

    it('fails, without recording a check, when no listing could be embedded', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1), lens(2)])
        vi.mocked(getEmbedding).mockRejectedValue(new Error('503'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { client, update } = fakeSupabase({ data: [], error: null })

        await expect(checkUpload(client, upload)).rejects.toThrow(/None of the 2 listings/)
        expect(update).not.toHaveBeenCalled()
    })

    it('still succeeds, and reports it, when only some listings fail to embed', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1), lens(2)])
        vi.mocked(getEmbedding).mockRejectedValueOnce(new Error('403'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { client } = fakeSupabase({ data: [row(2)], error: null })

        await expect(checkUpload(client, upload)).resolves.toMatchObject({ newMatches: [row(2)], unscored: 1 })
    })

    it('records when the upload was last checked, even with no matches', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(9)])
        const { client, update } = fakeSupabase({ data: [], error: null })

        await checkUpload(client, upload)

        expect(update).toHaveBeenCalledWith({ last_checked_at: expect.any(String) })
    })

    it('still succeeds when last_checked_at cannot be saved', async () => {
        vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { client, update } = fakeSupabase({ data: [row(1)], error: null })
        update.mockImplementation(() => { throw new Error('column does not exist') })

        await expect(checkUpload(client, upload)).resolves.toMatchObject({ newMatches: [row(1)] })
        expect(sendMatchEmail).toHaveBeenCalledOnce()
    })

    it('throws for an upload without an embedding', async () => {
        const { client } = fakeSupabase({ data: [], error: null })
        await expect(checkUpload(client, { ...upload, embedding: null })).rejects.toThrow(/no embedding/)
        expect(searchGoogleLens).not.toHaveBeenCalled()
    })

    describe('combined mode', () => {
        const at = (sim: number) => [sim, Math.sqrt(1 - sim * sim)]
        const combinedUpload: UploadRow = { ...upload, embedding: [1, 0], dino_embedding: [1, 0] }
        const saved = (n: number, tier: 'strong' | 'possible') => ({ ...row(n), tier, dino_similarity: 0.5 })

        beforeEach(() => {
            // Listing 1: both models agree. Listing 2: only CLIP likes it.
            vi.mocked(getBothEmbeddings).mockImplementation(async url =>
                url.endsWith('/1.jpg') ? { clip: at(0.9), dinov2: at(0.8) } : { clip: at(0.95), dinov2: at(0.5) })
        })

        it('saves both tiers but emails only strong matches', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1), lens(2)])
            const { client, upsert } = fakeSupabase({ data: [saved(1, 'strong'), saved(2, 'possible')], error: null })

            const result = await checkUpload(client, combinedUpload, { mode: 'combined' })

            const rows = vi.mocked(upsert).mock.calls[0][0] as { tier: string }[]
            expect(rows.map(r => r.tier)).toEqual(['strong', 'possible'])
            expect(sendMatchEmail).toHaveBeenCalledWith(upload.email, upload.image_url, 'pink pig', [saved(1, 'strong')])
            expect(result.emailed).toBe(1)
            expect(getEmbedding).not.toHaveBeenCalled()
        })

        it('sends no email when every new match is only possible', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(2)])
            const { client } = fakeSupabase({ data: [saved(2, 'possible')], error: null })

            const result = await checkUpload(client, combinedUpload, { mode: 'combined' })

            expect(sendMatchEmail).not.toHaveBeenCalled()
            expect(result.emailed).toBe(0)
        })

        it('falls back to CLIP alone for an upload without a DINOv2 embedding', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
            const { client, upsert } = fakeSupabase({ data: [{ ...row(1), tier: 'strong' }], error: null })

            await checkUpload(client, { ...upload, dino_embedding: null }, { mode: 'combined' })

            expect(getBothEmbeddings).not.toHaveBeenCalled()
            expect(vi.mocked(upsert).mock.calls[0][0]).toEqual([{ upload_id: 'upload-1', ...row(1), tier: 'strong', dino_similarity: null }])
            expect(sendMatchEmail).toHaveBeenCalledOnce()
        })

        it('ignores DINOv2 embeddings in clip mode', async () => {
            vi.mocked(searchGoogleLens).mockResolvedValue([lens(1)])
            const { client, upsert } = fakeSupabase({ data: [row(1)], error: null })

            await checkUpload(client, combinedUpload)

            expect(getBothEmbeddings).not.toHaveBeenCalled()
            expect(vi.mocked(upsert).mock.calls[0][0]).toEqual([{ upload_id: 'upload-1', ...row(1) }])
        })
    })
})
