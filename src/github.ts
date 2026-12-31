export type PullState = { number: number; state: 'open' | 'merged' | 'closed'; closedAt: number | null }
export type GitHub = {
  /** The glossary on main, with the commit that holds it. */
  readGlossary(): Promise<{ text: string; sha: string; commit: string }>
  findPull(branch: string): Promise<PullState | null>
  anyOpenDraft(): Promise<boolean>
  openPull(p: { branch: string; fromCommit: string; fileSha: string; text: string; title: string; body: string }): Promise<number>
}

const OWNER = 'Giftedx'
const NAME = 'rs-sdk-glossary'
const REPO = `/repos/${OWNER}/${NAME}`
const FILE = `${REPO}/contents/GLOSSARY.md`
const DRAFT = 'draft/'

const toBase64 = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
const fromBase64 = (s: string) => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0))
const utf8 = (s: string) => new TextEncoder().encode(s)
const urlSafe = (b64: string) => b64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

export async function signLogin(clientId: string, pem: string, now: number): Promise<string> {
  if (pem.includes('BEGIN RSA PRIVATE KEY'))
    throw new Error('GH_PRIVATE_KEY is PKCS#1. Convert it: openssl pkcs8 -topk8 -nocrypt -in key.pem -out key8.pem')
  const der = fromBase64(pem.replaceAll('\\n', '\n').replace(/-----[^-]+-----/g, ''))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const seconds = Math.floor(now / 1000)
  // GitHub allows 10 minutes at most. Its clock can be behind this one, so start 60 s ago.
  const claims = { iat: seconds - 60, exp: seconds + 540, iss: clientId }
  const text = [{ alg: 'RS256', typ: 'JWT' }, claims].map(o => urlSafe(toBase64(utf8(JSON.stringify(o))))).join('.')
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, utf8(text))
  return `${text}.${urlSafe(toBase64(new Uint8Array(signature)))}`
}

type Pull = { number: number; state: string; merged_at: string | null; closed_at: string | null; head: { ref: string; repo: { full_name: string } | null } }

export function makeGitHub(
  env: { GH_APP_CLIENT_ID: string; GH_INSTALLATION_ID: string; GH_PRIVATE_KEY: string },
  now: () => number,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): GitHub {
  let login: Promise<string> | undefined

  async function send(token: string, method: string, path: string, body?: unknown): Promise<Response> {
    return fetchFn(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'user-agent': NAME,
        'x-github-api-version': '2022-11-28',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }
  // GitHub's own message can repeat what we sent, so the error leaves it out.
  const failed = (r: Response, method: string, path: string) => new Error(`GitHub ${r.status} on ${method} ${path}`)

  async function getToken() {
    const path = `/app/installations/${env.GH_INSTALLATION_ID}/access_tokens`
    const jwt = await signLogin(env.GH_APP_CLIENT_ID, env.GH_PRIVATE_KEY, now())
    const r = await send(jwt, 'POST', path, { repositories: [NAME], permissions: { contents: 'write', pull_requests: 'write' } })
    if (!r.ok) throw failed(r, 'POST', path)
    return (await r.json<{ token: string }>()).token
  }
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await send(await (login ??= getToken()), method, path, body)
    if (!r.ok) throw failed(r, method, path)
    return r.json<T>()
  }

  return {
    async readGlossary() {
      const { object } = await call<{ object: { sha: string } }>('GET', `${REPO}/git/ref/heads/main`)
      const file = await call<{ sha: string; content: string }>('GET', `${FILE}?ref=${object.sha}`)
      return { text: new TextDecoder().decode(fromBase64(file.content)), sha: file.sha, commit: object.sha }
    },

    async findPull(branch) {
      const [pull] = await call<Pull[]>('GET', `${REPO}/pulls?state=all&head=${encodeURIComponent(`${OWNER}:${branch}`)}`)
      if (!pull) return null
      const state = pull.merged_at ? 'merged' : pull.state === 'open' ? 'open' : 'closed'
      return { number: pull.number, state, closedAt: pull.closed_at ? Date.parse(pull.closed_at) : null }
    },

    async anyOpenDraft() {
      for (let page = 1; ; page++) {
        const pulls = await call<Pull[]>('GET', `${REPO}/pulls?state=open&per_page=100&page=${page}`)
        // Anyone can open a pull request from a fork. Such a branch must not stop the job.
        if (pulls.some(p => p.head.ref.startsWith(DRAFT) && p.head.repo?.full_name === `${OWNER}/${NAME}`)) return true
        if (pulls.length < 100) return false
      }
    },

    async openPull(p) {
      const path = `${REPO}/git/refs`
      const made = await send(await (login ??= getToken()), 'POST', path, { ref: `refs/heads/${p.branch}`, sha: p.fromCommit })
      if (!made.ok) {
        const { message } = await made.json<{ message?: string }>().catch(() => ({ message: '' }))
        if (made.status !== 422 || message !== 'Reference already exists') throw failed(made, 'POST', path)
        // An earlier run stopped halfway. Start its branch again from main.
        await call('PATCH', `${path}/heads/${p.branch}`, { sha: p.fromCommit, force: true })
      }
      await call('PUT', FILE, { message: p.title, content: toBase64(utf8(p.text)), sha: p.fileSha, branch: p.branch })
      return (await call<{ number: number }>('POST', `${REPO}/pulls`, { title: p.title, body: p.body, head: p.branch, base: 'main' })).number
    },
  }
}
