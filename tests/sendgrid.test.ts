import { describe, expect, it, vi } from 'vitest'
import sgMail from '@sendgrid/mail'
import { sendMatchEmail } from '../lib/sendgrid'

vi.mock('@sendgrid/mail', () => ({ default: { setApiKey: vi.fn(), send: vi.fn() } }))

describe('sendMatchEmail', () => {
    it('escapes text from listings so it cannot inject HTML', async () => {
        await sendMatchEmail('someone@example.com', 'https://img.example/u.jpg', '<b>pig</b>', [{
            title: '<script>alert(1)</script>',
            listing_url: 'https://shop.example/1" onclick="steal()',
            image_url: 'https://img.example/1.jpg',
            similarity: 0.91,
            source: 'shop.example',
        }])

        const html = vi.mocked(sgMail.send).mock.calls[0][0] as { html: string }
        expect(html.html).not.toContain('<script>')
        expect(html.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
        expect(html.html).not.toContain('" onclick="')
        expect(html.html).toContain('&quot; onclick=&quot;steal()')
        expect(html.html).toContain('&lt;b&gt;pig&lt;/b&gt;')
        expect(html.html).toContain('91% match')
    })

    it('uses the right subject for one match and for several', async () => {
        const match = { title: 'Pig', listing_url: 'https://s.example/1', image_url: 'https://i.example/1.jpg', similarity: 0.9, source: 's.example' }

        await sendMatchEmail('a@example.com', 'https://i.example/u.jpg', '', [match])
        await sendMatchEmail('a@example.com', 'https://i.example/u.jpg', '', [match, match])

        const subjects = vi.mocked(sgMail.send).mock.calls.map(c => (c[0] as { subject: string }).subject)
        expect(subjects).toEqual([
            'We found 1 possible match for your search',
            'We found 2 possible matches for your search',
        ])
    })
})
