// Local labeling tool for eval/data. Runs only on your machine (127.0.0.1)
// and is not part of the deployed app.
//
//   npm run eval:label      then open http://localhost:4000

import { createServer, type IncomingMessage } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadDataset, loadUpload, saveUpload, type Label } from './common'

const PORT = Number(process.env.PORT ?? 4000)
const page = readFileSync(join(import.meta.dirname, 'label.html'), 'utf8')

async function readJson(req: IncomingMessage): Promise<unknown> {
    let body = ''
    for await (const chunk of req) {
        body += chunk
        if (body.length > 10_000) throw new Error('Body too large')
    }
    return JSON.parse(body)
}

const server = createServer(async (req, res) => {
    try {
        if (req.method === 'GET' && req.url === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            return res.end(page)
        }
        if (req.method === 'GET' && req.url === '/api/data') {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            return res.end(JSON.stringify(loadDataset()))
        }
        if (req.method === 'POST' && req.url === '/api/label') {
            const { upload_id, link, label } = (await readJson(req)) as {
                upload_id: string
                link: string
                label: Label
            }
            if (!['match', 'not_match', null].includes(label)) throw new Error('Invalid label')
            const upload = loadUpload(upload_id)
            const candidate = upload?.candidates.find(c => c.link === link)
            if (!upload || !candidate) {
                res.writeHead(404)
                return res.end('Not found')
            }
            candidate.label = label
            saveUpload(upload)
            res.writeHead(204)
            return res.end()
        }
        res.writeHead(404)
        res.end('Not found')
    } catch (err) {
        res.writeHead(400)
        res.end(err instanceof Error ? err.message : 'Bad request')
    }
})

server.listen(PORT, '127.0.0.1', () => {
    console.log(`Labeling ${loadDataset().length} upload(s) at http://localhost:${PORT}`)
})
