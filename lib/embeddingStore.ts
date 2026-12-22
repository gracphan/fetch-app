// Server-only: a cache of listing-image embeddings, so the daily job doesn't
// recompute the same listings every day.
//
// Rows are keyed by (image_url, variant). The variant records how the
// embedding was made (model + background removal), so embeddings made with
// different settings are never compared with each other.

import type { SupabaseClient } from '@supabase/supabase-js'

export interface EmbeddingStore {
    getMany(imageUrls: string[]): Promise<Map<string, number[]>>
    saveMany(entries: [imageUrl: string, embedding: number[]][]): Promise<void>
    // Marks cached rows as still in use, so pruning keeps them.
    touch(imageUrls: string[]): Promise<void>
}

const TABLE = 'listing_embeddings'

export function supabaseEmbeddingStore(admin: SupabaseClient, variant: string): EmbeddingStore {
    return {
        async getMany(imageUrls) {
            if (imageUrls.length === 0) return new Map()
            const { data, error } = await admin
                .from(TABLE)
                .select('image_url, embedding')
                .eq('variant', variant)
                .in('image_url', imageUrls)
            if (error) throw new Error(`Reading embedding cache failed: ${error.message}`)
            return new Map((data ?? []).map(row => [row.image_url as string, row.embedding as number[]]))
        },

        async saveMany(entries) {
            if (entries.length === 0) return
            const { error } = await admin.from(TABLE).upsert(
                entries.map(([image_url, embedding]) => ({ image_url, variant, embedding })),
                { onConflict: 'image_url,variant', ignoreDuplicates: true }
            )
            if (error) throw new Error(`Writing embedding cache failed: ${error.message}`)
        },

        async touch(imageUrls) {
            if (imageUrls.length === 0) return
            const { error } = await admin
                .from(TABLE)
                .update({ last_used_at: new Date().toISOString() })
                .eq('variant', variant)
                .in('image_url', imageUrls)
            if (error) throw new Error(`Updating embedding cache failed: ${error.message}`)
        },
    }
}

// Deletes cached embeddings no search has used for `days` days.
export async function pruneEmbeddingCache(admin: SupabaseClient, days = 30): Promise<void> {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
    const { error } = await admin.from(TABLE).delete().lt('last_used_at', cutoff)
    if (error) throw new Error(`Pruning embedding cache failed: ${error.message}`)
}
