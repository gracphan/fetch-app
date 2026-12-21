import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { checkUpload } from '@/lib/matching'
import { GET as cron } from '@/app/api/cron/route'
import { POST as checkMatches } from '@/app/api/check-matches/route'

vi.mock('@/lib/matching', () => ({ checkUpload: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

const noMatches = { found: [], newMatches: [], totalChecked: 0 }

describe('GET /api/cron', () => {
    const uploads = [{ id: 'a' }, { id: 'b' }]

    beforeEach(() => {
        // from('uploads').select().eq().not() -> the active uploads
        const query = { select: () => query, eq: () => query, not: async () => ({ data: uploads, error: null }) }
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
            .mockResolvedValueOnce({ found: [], newMatches: [{} as never, {} as never], totalChecked: 10 })

        const res = await call('Bearer right')

        expect(res.status).toBe(200)
        expect(checkUpload).toHaveBeenCalledTimes(2)
        expect(await res.json()).toEqual({ processed: 2, results: [{ upload_id: 'b', matches_found: 2 }] })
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
        vi.mocked(checkUpload).mockResolvedValue({ found: [{} as never], newMatches: [{} as never], totalChecked: 10 })

        const res = await call({ upload_id: 'u1' })

        expect(res.status).toBe(200)
        expect(await res.json()).toMatchObject({ new_matches: 1, total_checked: 10 })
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
