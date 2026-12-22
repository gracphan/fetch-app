// Server-only: the listing-embedding caches for the current matching mode.

import type { SupabaseClient } from '@supabase/supabase-js'
import { APP_DINO_VARIANT, APP_EMBED_VARIANT } from './embedding'
import { supabaseEmbeddingStore } from './embeddingStore'
import type { CheckOptions, MatchingMode } from './matching'

export function searchStores(admin: SupabaseClient, mode: MatchingMode): NonNullable<CheckOptions['stores']> {
    const clip = supabaseEmbeddingStore(admin, APP_EMBED_VARIANT)
    return mode === 'combined'
        ? { clip, dinov2: supabaseEmbeddingStore(admin, APP_DINO_VARIANT) }
        : { clip }
}
