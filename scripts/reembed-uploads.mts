// Adds DINOv2 embeddings to uploads made before combined matching, so they
// can use both models instead of falling back to CLIP alone.
//
//   npm run reembed              fill in uploads that have no DINOv2 embedding
//   npm run reembed -- --dry-run list them without changing anything
//
// Needs .env.local (Supabase URL + service role key), the dino_embedding
// column from the README, and the updated Space (with /embed_both).
// The CLIP embedding is left as it is: same model and settings, same result.

import { parseArgs } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { APP_EMBED_OPTIONS, getBothEmbeddings } from '../lib/embedding'

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } })
const dryRun = values['dry-run']

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
    console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local')
    process.exit(1)
}
const admin = createClient(url, key)

const { data: uploads, error } = await admin
    .from('uploads')
    .select('id, image_url, description')
    .is('dino_embedding', null)
    .not('embedding', 'is', null)
if (error) {
    console.error(`Reading uploads failed: ${error.message}`)
    if (error.message.includes('dino_embedding')) console.error('Run the SQL in the README first (adds the column).')
    process.exit(1)
}

console.log(`${uploads.length} uploads need a DINOv2 embedding${dryRun ? ' (dry run, nothing will change)' : ''}`)
let done = 0
let failed = 0
for (const [i, upload] of uploads.entries()) {
    const label = `${i + 1}/${uploads.length} ${upload.description || upload.id}`
    if (dryRun) {
        console.log(`  ${label}`)
        continue
    }
    try {
        const { dinov2 } = await getBothEmbeddings(upload.image_url, APP_EMBED_OPTIONS.removeBackground !== false)
        const { error: updateError } = await admin.from('uploads').update({ dino_embedding: dinov2 }).eq('id', upload.id)
        if (updateError) throw new Error(updateError.message)
        done++
        console.log(`  ✓ ${label}`)
    } catch (err) {
        failed++
        console.log(`  ✗ ${label}: ${err instanceof Error ? err.message : err}`)
        if (err instanceof Error && err.message.includes('Deploy the updated Space')) process.exit(1)
    }
}
if (!dryRun) console.log(`\nDone: ${done} updated, ${failed} failed.${failed ? ' Run it again to retry the failures.' : ''}`)
