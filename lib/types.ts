// Row shapes of the Supabase tables, as the pages use them.

export interface Upload {
    id: string
    user_id: string
    email: string
    description: string | null
    image_url: string
    status: 'active' | 'paused'
    created_at: string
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
}
