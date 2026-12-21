// Snapshot Google Lens candidates for uploads into eval/data, so labeling and
// experiments never spend SerpAPI credits again.
//
//   npm run eval:collect                  every upload that has an embedding
//   npm run eval:collect -- <id> <id>     only these uploads
//   --top 10      candidates to keep per upload (the app scores the top 10)
//   --force       re-run Lens for uploads already collected (labels are kept)
//
// Labels are pre-filled from the app: "This is it!" -> match,
// "not a match" -> not_match. Everything else starts unlabeled.

import { parseArgs } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { searchGoogleLens } from '../../lib/lens'
import { loadUpload, saveUpload, type Candidate, type Label } from './common'

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        top: { type: 'string', default: '10' },
        force: { type: 'boolean', default: false },
    },
})
const top = Number(values.top)

for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SERPAPI_KEY']) {
    if (!process.env[name]) throw new Error(`${name} is not set. Is it in .env.local?`)
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

let query = supabase.from('uploads').select('id, image_url, description').order('created_at')
query = positionals.length > 0 ? query.in('id', positionals) : query.not('embedding', 'is', null)
const { data: uploads, error } = await query
if (error) throw new Error(error.message)

console.log(`Found ${uploads.length} upload(s)`)

let collected = 0
for (const upload of uploads) {
    const existing = loadUpload(upload.id)
    if (existing && !values.force) {
        console.log(`- ${upload.id}: already collected, skipping (use --force to refresh)`)
        continue
    }

    let lens
    try {
        lens = await searchGoogleLens(upload.image_url)
    } catch (err) {
        console.error(`- ${upload.id}: ${err instanceof Error ? err.message : err}`)
        continue
    }

    const { data: appLabels } = await supabase
        .from('matches')
        .select('listing_url, confirmed, rejected')
        .eq('upload_id', upload.id)

    const labelFor = (link: string): Label => {
        // Labels made in this tool win over labels from the app.
        const previous = existing?.candidates.find(c => c.link === link)?.label
        if (previous !== undefined && previous !== null) return previous
        const row = appLabels?.find(m => m.listing_url === link)
        if (row?.confirmed) return 'match'
        if (row?.rejected) return 'not_match'
        return null
    }

    const candidates: Candidate[] = lens
        .map((c, i) => ({ ...c, position: c.position ?? i + 1 }))
        .slice(0, top)
        .filter(c => c.link && c.image)
        .map(c => ({
            position: c.position,
            title: c.title ?? '',
            link: c.link!,
            image: c.image!,
            label: labelFor(c.link!),
        }))

    saveUpload({
        upload_id: upload.id,
        image_url: upload.image_url,
        description: upload.description,
        collected_at: new Date().toISOString(),
        candidates,
    })
    collected++
    const prefilled = candidates.filter(c => c.label !== null).length
    console.log(`- ${upload.id}: ${candidates.length} candidates (${prefilled} labeled from the app)`)
}

console.log(`\nCollected ${collected} upload(s). Next: npm run eval:label`)
