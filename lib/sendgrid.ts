import sgMail from '@sendgrid/mail'

sgMail.setApiKey(process.env.SENDGRID_API_KEY!)

interface Match {
    title: string
    listing_url: string
    image_url: string
    similarity: number
    source: string
}

// Listing titles and URLs come from third-party sites, so escape them
// before putting them in the email.
function esc(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

export async function sendMatchEmail(
    toEmail: string,
    uploadImageUrl: string,
    uploadDescription: string,
    matches: Match[]
) {
    const matchesHtml = matches.map(m => `
        <div style="margin-bottom: 20px; padding: 16px; border: 1px solid #eee; border-radius: 8px; font-family: sans-serif;">
            <img src="${esc(m.image_url)}" width="120" height="120" style="border-radius: 8px; object-fit: cover; display: block; margin-bottom: 10px;" />
            <div style="font-weight: 600; font-size: 14px; margin-bottom: 4px;">${esc(m.title)}</div>
            <div style="font-size: 12px; color: #888; margin-bottom: 8px;">${esc(m.source)} · ${Math.round(m.similarity * 100)}% match</div>
            <a href="${esc(m.listing_url)}" style="display: inline-block; padding: 8px 16px; background: #000; color: #fff; border-radius: 6px; text-decoration: none; font-size: 13px;">
                View listing →
            </a>
        </div>
    `).join('')

    await sgMail.send({
        to: toEmail,
        from: process.env.SENDGRID_FROM_EMAIL!,
        subject: `We found ${matches.length} possible match${matches.length > 1 ? 'es' : ''} for your search`,
        html: `
            <div style="max-width: 500px; font-family: sans-serif; padding: 20px;">
                <h2 style="margin-bottom: 4px;">Possible matches found</h2>
                <p style="color: #666; margin-bottom: 20px;">
                    You were looking for: <strong>${esc(uploadDescription) || 'your item'}</strong>
                </p>
                <img src="${esc(uploadImageUrl)}" width="100" height="100" 
                    style="border-radius: 8px; object-fit: cover; display: block; margin-bottom: 24px;" />
                <p style="color: #666; margin-bottom: 16px;">
                    Here's what we found — take a look and see if any are the real thing:
                </p>
                ${matchesHtml}
                <p style="color: #aaa; font-size: 12px; margin-top: 24px;">
                    These results are based on visual similarity. Click through to verify before purchasing.
                </p>
            </div>
        `,
    })
}