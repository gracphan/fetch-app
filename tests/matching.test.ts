import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkUpload, type UploadRow } from '../lib/matching'
import { searchGoogleLens } from '../lib/lens'
import { getEmbedding } from '../lib/embedding'
import { sendMatchEmail } from '../lib/sendgrid'

vi.mock('../lib/lens', () => ({ searchGoogleLens: vi.fn() }))
vi.mock('../lib/sendgrid', () => ({ sendMatchEmail: vi.fn() }))
vi.mock('../lib/embedding', async importOriginal => ({
    ...(await importOriginal<typeof import('../lib/embedding')>()),
    getEmbedding: vi.fn(),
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

// Fake Supabase client: from('matches').upsert(...).select(...) resolves to `result`.
function fakeSupabase(result: { data: unknown; error: unknown }) {
    const select = vi.fn(async () => result)
    const upsert = vi.fn(() => ({ select }))
    const client = { from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient
    return { client, upsert }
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

    it('throws for an upload without an embedding', async () => {
        const { client } = fakeSupabase({ data: [], error: null })
        await expect(checkUpload(client, { ...upload, embedding: null })).rejects.toThrow(/no embedding/)
        expect(searchGoogleLens).not.toHaveBeenCalled()
    })
})
