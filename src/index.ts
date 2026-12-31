import Anthropic from '@anthropic-ai/sdk'
import { askClaude } from './draft'
import { makeGitHub } from './github'
import { listWords, parseGlossary } from './glossary'
import { runJob } from './job'
import { cleanPaste, savePaste } from './pastes'
import { findSecret } from './secrets'

const MAX_BYTES = 20_480
const say = (status: number, text: string, headers: HeadersInit = {}) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })

/** Reads the body, but stops as soon as it is too long. */
async function readLimited(request: Request): Promise<string | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_BYTES) return null
    chunks.push(chunk)
  }
  return new Blob(chunks).text()
}

async function takePaste(request: Request, env: Env): Promise<Response> {
  const { success } = await env.PASTE_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })
  if (!success) return say(429, 'Too fast. Wait a minute.')
  const raw = await readLimited(request)
  if (raw === null) return say(413, 'Too long. The limit is 20 KB.')
  const secret = findSecret(raw)
  if (secret) return say(400, `Line ${secret.line} looks like a password or key. Remove it and send again.`)
  const paste = cleanPaste(raw)
  if (!paste.ok) return say(400, paste.error)
  return await savePaste(env.DB, paste, Date.now()) === 'full'
    ? say(429, 'Full for today. Try again tomorrow.')
    : say(200, 'Saved.')
}

const GLOSSARY = 'https://raw.githubusercontent.com/Giftedx/rs-sdk-glossary/main/GLOSSARY.md'

async function fromGlossary(read: (text: string) => unknown): Promise<Response> {
  try {
    const r = await fetch(GLOSSARY, { cf: { cacheTtl: 300, cacheEverything: true } })
    if (r.ok) return Response.json(read(await r.text()), { headers: { 'cache-control': 'public, max-age=300' } })
  } catch {
    // The page says so, or leaves the number out.
  }
  return say(503, 'GitHub does not answer.')
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/rs-sdk-glossary/api/paste')
      return request.method === 'POST' ? takePaste(request, env) : say(405, 'Use POST.', { allow: 'POST' })
    if (pathname === '/rs-sdk-glossary/api/count') return fromGlossary(text => ({ count: parseGlossary(text).count }))
    if (pathname === '/rs-sdk-glossary/api/words') return fromGlossary(listWords)
    return say(404, 'Not found.')
  },

  async scheduled(_event, env) {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 })
    try {
      console.log(await runJob({
        db: env.DB,
        gh: makeGitHub(env, Date.now),
        ask: (glossary, pastes, refused) => askClaude(client, glossary, pastes, refused),
        now: Date.now(),
      }))
    } catch (e) {
      console.error(e instanceof Error ? e.message : 'unknown error')
      // Cloudflare then shows the run as failed.
      throw new Error('The daily job failed')
    }
  },
} satisfies ExportedHandler<Env>
