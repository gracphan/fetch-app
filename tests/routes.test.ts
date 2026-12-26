import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { checkUpload } from '@/lib/matching'
import { GET as cron } from '@/app/api/cron/route'
import { POST as checkMatches } from '@/app/api/check-matches/route'

vi.mock('@/lib/matching', async importOriginal => ({
    ...(await importOriginal<typeof import('@/lib/matching')>()),
    checkUpload: vi.fn(),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

const noMatches = { found: [], newMatches: [], emailed: 0, totalChecked: 0, unscored: 0, cache: { hits: 0, misses: 0 } }

describe('GET /api/cron', () => {
    const uploads = [{ id: 'a' }, { id: 'b' }]
    let selected: string[]

    beforeEach(() => {
        selected = []
        // from('uploads').select().eq().not() -> the active uploads
        const query = {
            select: (columns: string) => { selected.push(columns); return query },
            eq: () => query,
            not: async () => ({ data: uploads, error: null }),
        }
        vi.mocked(createServiceClient).mockReturnValue({ from: () => query } as never)
        vi.mocked(checkUpload).mockResolvedValue(noMatches)
        vi.spyOn(console, 'log').mockImplementation(() => {})
    })

    const call = (auth?: string) =>
        cron(new Request('http://localhost/api/cron', { headers: auth ? { authorization: auth } : {} }))

    it('rejects every request when CRON_SECRET is not set', async () => {
        // Unset, a naive check would expect the literal header "Bearer undefined".
        vi.stubEnv('CRON_SECRET', undefined)
        expect((await call('Bearer undefined')).status).toBe(401)
        expect(checkUpload).not.toHaveBeenCalled()
    })

    it('rejects every request when CRON_SECRET is empty', async () => {
        vi.stubEnv('CRON_SECRET', '')
        expect((await call('Bearer')).status).toBe(401)
        expect(checkUpload).not.toHaveBeenCalled()
    })

    it('rejects a wrong or missing secret', async () => {
        vi.stubEnv('CRON_SECRET', 'right')
        expect((await call('Bearer wrong')).status).toBe(401)
        expect((await call()).status).toBe(401)
    })

    it('checks every active upload, even if one fails', async () => {
        vi.stubEnv('CRON_SECRET', 'right')
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.mocked(checkUpload)
            .mockRejectedValueOnce(new Error('SerpAPI down'))
            .mockResolvedValueOnce({ found: [], newMatches: [{} as never, {} as never], emailed: 1, totalChecked: 10, unscored: 0, cache: { hits: 7, misses: 3 } })

        const res = await call('Bearer right')

        expect(res.status).toBe(200)
        expect(checkUpload).toHaveBeenCalledTimes(2)
        expect(await res.json()).toMatchObject({
            processed: 2,
            failed: 1,
            results: [{ upload_id: 'b', matches_found: 2, emailed: 1 }],
            cache: { hits: 7, misses: 3 },
        })
    })

    it('passes the listing-embedding cache to every search', async () => {
        vi.stubEnv('CRON_SECRET', 'right')
        vi.spyOn(console, 'error').mockImplementation(() => {})

        await call('Bearer right')

        for (const args of vi.mocked(checkUpload).mock.calls) {
            expect(args[2]?.stores?.clip).toMatchObject({ getMany: expect.any(Function), saveMany: expect.any(Function) })
        }
    })

    it('uses CLIP alone unless MATCHING_MODE=combined', async () => {
        vi.stubEnv('CRON_SECRET', 'right')

        await call('Bearer right')

        expect(selected[0]).not.toContain('dino_embedding')
        expect(vi.mocked(checkUpload).mock.calls[0][2]).toMatchObject({ mode: 'clip' })
        expect(vi.mocked(checkUpload).mock.calls[0][2]?.stores?.dinov2).toBeUndefined()
    })

    it('loads DINOv2 embeddings and both caches in combined mode', async () => {
        vi.stubEnv('CRON_SECRET', 'right')
        vi.stubEnv('MATCHING_MODE', 'combined')

        const res = await call('Bearer right')

        expect(selected[0]).toContain('dino_embedding')
        const options = vi.mocked(checkUpload).mock.calls[0][2]
        expect(options).toMatchObject({ mode: 'combined' })
        expect(options?.stores?.dinov2).toMatchObject({ getMany: expect.any(Function) })
        expect(await res.json()).toMatchObject({ mode: 'combined' })
    })
})

describe('POST /api/check-matches', () => {
    let eqCalls: [string, unknown][]
    let uploadResult: { data: unknown; error: unknown }

    function signIn(user: { id: string } | null) {
        eqCalls = []
        const query = {
            select: () => query,
            eq: (column: string, value: unknown) => { eqCalls.push([column, value]); return query },
            single: async () => uploadResult,
        }
        vi.mocked(createServerClient).mockResolvedValue({
            auth: { getUser: async () => ({ data: { user } }) },
            from: () => query,
        } as never)
    }

    const call = (body: unknown) =>
        checkMatches(new Request('http://localhost/api/check-matches', { method: 'POST', body: JSON.stringify(body) }))

    beforeEach(() => {
        uploadResult = { data: { id: 'u1', embedding: [1] }, error: null }
        vi.mocked(checkUpload).mockResolvedValue(noMatches)
    })

    it('requires sign-in', async () => {
        signIn(null)
        expect((await call({ upload_id: 'u1' })).status).toBe(401)
        expect(checkUpload).not.toHaveBeenCalled()
    })

    it('requires an upload_id', async () => {
        signIn({ id: 'user-1' })
        expect((await call({})).status).toBe(400)
    })

    it("only looks up the signed-in user's own uploads", async () => {
        signIn({ id: 'user-1' })
        uploadResult = { data: null, error: { message: 'no rows' } }

        const res = await call({ upload_id: 'someone-elses' })

        expect(res.status).toBe(404)
        expect(eqCalls).toContainEqual(['user_id', 'user-1'])
        expect(checkUpload).not.toHaveBeenCalled()
    })

    it('returns the number of new matches', async () => {
        signIn({ id: 'user-1' })
        vi.mocked(checkUpload).mockResolvedValue({
            found: [{} as never, {} as never],
            newMatches: [{ tier: 'strong' } as never, { tier: 'possible' } as never],
            emailed: 1,
            totalChecked: 10,
            unscored: 3,
            cache: { hits: 0, misses: 0 },
        })

        const res = await call({ upload_id: 'u1' })

        expect(res.status).toBe(200)
        expect(await res.json()).toMatchObject({ new_matches: 2, new_strong: 1, new_possible: 1, total_checked: 10, unscored: 3 })
    })

    it('returns 500 without details when the search fails', async () => {
        signIn({ id: 'user-1' })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.mocked(checkUpload).mockRejectedValue(new Error('SERPAPI_KEY=secret leaked?'))

        const res = await call({ upload_id: 'u1' })

        expect(res.status).toBe(500)
        expect(await res.json()).toEqual({ error: 'Search failed' })
    })
})
