// Row shapes of the Supabase tables, as the pages use them.

export interface Upload {
    id: string
    user_id: string
    email: string
    description: string | null
    image_url: string
    status: 'active' | 'paused'
    created_at: string
    // Optional columns (see the README's SQL). Missing until they're added.
    last_checked_at?: string | null  // last search, by the daily job or "Search now"
    last_viewed_at?: string | null   // when the user last opened its page
}

export interface Match {
    id: string
    upload_id: string
    listing_url: string
    title: string
    image_url: string
    similarity: number
    source: string
    rejected: boolean
    confirmed: boolean
    // Combined matching only. Missing on older rows, which count as 'strong'.
    tier?: 'strong' | 'possible'
    dino_similarity?: number | null
    created_at?: string  // optional column: when the match was found
    emailed_at?: string | null  // optional column: when it was emailed; null = not sent
}
