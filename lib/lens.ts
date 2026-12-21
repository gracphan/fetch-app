// Server-only: Google Lens visual matches via SerpAPI (uses SERPAPI_KEY).

import type { LensResult } from './scoring'

export async function searchGoogleLens(imageUrl: string): Promise<LensResult[]> {
    const res = await fetch(
        `https://serpapi.com/search?engine=google_lens&url=${encodeURIComponent(imageUrl)}&type=visual_matches&api_key=${process.env.SERPAPI_KEY}`
    )
    if (!res.ok) throw new Error(`SerpAPI request failed with status ${res.status}`)
    const data = await res.json()
    return data.visual_matches ?? []
}
