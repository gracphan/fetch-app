// Client-safe helpers for the embedding service (no server-only imports).

const SERVICE_URL = 'https://gracephan-clip-embeddings.hf.space'

export type EmbedModel = 'clip' | 'dinov2'

export interface EmbedOptions {
    // Defaults to 'clip' (the service's default).
    model?: EmbedModel
    // Defaults to true (the service's default). Pass false to embed the raw image.
    removeBackground?: boolean
}

// How the app embeds images. Uploads and listings must use the same settings,
// or their similarity scores mean nothing. The listing-embedding cache is keyed
// by APP_EMBED_VARIANT, so changing these settings starts a fresh cache.
// (Existing uploads keep their old embeddings and would need re-embedding.)
export const APP_EMBED_OPTIONS: EmbedOptions = { model: 'clip', removeBackground: true }

export function embedVariant(options: EmbedOptions): string {
    return `${options.model ?? 'clip'}:${options.removeBackground === false ? 'raw' : 'bg'}`
}

export const APP_EMBED_VARIANT = embedVariant(APP_EMBED_OPTIONS)

// The second model used by the combined matching mode (see lib/scoring.ts).
export const APP_DINO_OPTIONS: EmbedOptions = { model: 'dinov2', removeBackground: true }
export const APP_DINO_VARIANT = embedVariant(APP_DINO_OPTIONS)

export interface BothEmbeddings {
    clip: number[]
    dinov2: number[]
}

// CLIP and DINOv2 embeddings of one image from a single request, so the slow
// background removal runs once instead of once per model.
export async function getBothEmbeddings(imageUrl: string, removeBackground = true): Promise<BothEmbeddings> {
    const params = new URLSearchParams({ image_url: imageUrl })
    if (!removeBackground) params.set('remove_bg', 'false')
    const res = await fetch(`${SERVICE_URL}/embed_both?${params}`)
    if (res.status === 404) throw new Error('Embedding service has no /embed_both. Deploy the updated Space first.')
    if (!res.ok) throw new Error(`Embedding service returned ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data.clip) || !Array.isArray(data.dinov2)) {
        throw new Error('Embedding service returned no embeddings')
    }
    return { clip: data.clip, dinov2: data.dinov2 }
}

// Embeds a new upload with both models. If the Space hasn't been updated yet,
// falls back to CLIP alone, which the app can still match with.
export async function embedUpload(imageUrl: string): Promise<{ clip: number[]; dinov2: number[] | null }> {
    try {
        return await getBothEmbeddings(imageUrl, APP_EMBED_OPTIONS.removeBackground !== false)
    } catch (err) {
        if (!(err instanceof Error && err.message.includes('/embed_both'))) throw err
        return { clip: await getEmbedding(imageUrl, APP_EMBED_OPTIONS), dinov2: null }
    }
}

// Per-stage timings reported by the updated service, if it sends them.
export interface EmbedTimings {
    download?: number
    remove_bg?: number
    clip?: number
    model?: number
}

export async function getEmbedding(imageUrl: string, options: EmbedOptions = {}): Promise<number[]> {
    return (await getEmbeddingDetailed(imageUrl, options)).embedding
}

export async function getEmbeddingDetailed(
    imageUrl: string,
    options: EmbedOptions = {}
): Promise<{ embedding: number[]; timingsMs?: EmbedTimings }> {
    const params = new URLSearchParams({ image_url: imageUrl })
    if (options.removeBackground === false) params.set('remove_bg', 'false')
    if (options.model && options.model !== 'clip') params.set('model', options.model)

    const res = await fetch(`${SERVICE_URL}/embed?${params}`)
    if (!res.ok) throw new Error(`Embedding service returned ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data.embedding)) throw new Error('Embedding service returned no embedding')

    // An older version of the service ignores options it doesn't know, which
    // would silently make two settings identical. The updated service echoes
    // its settings back, so check them.
    if (options.removeBackground === false && data.remove_bg !== false) {
        throw new Error('Embedding service ignored remove_bg=false. Deploy the updated Space first.')
    }
    if (options.model && options.model !== 'clip' && data.model !== options.model) {
        throw new Error(`Embedding service ignored model=${options.model}. Deploy the updated Space first.`)
    }
    return { embedding: data.embedding, timingsMs: data.timings_ms }
}

// CLIP text embedding, in the same space as CLIP image embeddings, so a
// description can be compared directly with a listing photo.
export async function getTextEmbedding(text: string): Promise<number[]> {
    const res = await fetch(`${SERVICE_URL}/embed_text?${new URLSearchParams({ text })}`)
    if (res.status === 404) throw new Error('Embedding service has no /embed_text. Deploy the updated Space first.')
    if (!res.ok) throw new Error(`Embedding service returned ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data.embedding)) throw new Error('Embedding service returned no embedding')
    return data.embedding
}

export async function checkEmbeddingService(): Promise<void> {
    const res = await fetch(`${SERVICE_URL}/`)
    if (!res.ok) throw new Error(`Embedding service is not responding (status ${res.status})`)
}

export function cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) throw new Error(`Embedding sizes differ: ${a.length} vs ${b.length}`)
    let dot = 0, magA = 0, magB = 0
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i]
        magA += a[i] * a[i]
        magB += b[i] * b[i]
    }
    return dot / (Math.sqrt(magA) * Math.sqrt(magB))
}
