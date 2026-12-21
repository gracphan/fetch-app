// Client-safe helpers for the CLIP embedding service (no server-only imports).

const EMBED_URL = 'https://gracephan-clip-embeddings.hf.space/embed'

export interface EmbedOptions {
    // Defaults to true (the service's default). Pass false to embed the raw image.
    removeBackground?: boolean
}

// Per-stage timings reported by the updated service, if it sends them.
export interface EmbedTimings {
    download?: number
    remove_bg?: number
    clip?: number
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

    const res = await fetch(`${EMBED_URL}?${params}`)
    if (!res.ok) throw new Error(`Embedding service returned ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data.embedding)) throw new Error('Embedding service returned no embedding')

    // An older version of the service ignores remove_bg, which would silently
    // make "with" and "without" background removal identical. The updated
    // service echoes the setting back, so check it.
    if (options.removeBackground === false && data.remove_bg !== false) {
        throw new Error('Embedding service ignored remove_bg=false. Deploy the updated Space first.')
    }
    return { embedding: data.embedding, timingsMs: data.timings_ms }
}

export async function checkEmbeddingService(): Promise<void> {
    const res = await fetch(EMBED_URL.replace(/\/embed$/, '/'))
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
