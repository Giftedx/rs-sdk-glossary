import { beforeAll, expect, test } from 'vitest'
import { makeGitHub } from '../src/github'

const NOW = Date.UTC(2027, 0, 1, 6, 17)
const REPO = '/repos/Giftedx/rs-sdk-glossary'
const TOKEN = 'ghs_testtoken'
let keys: CryptoKeyPair, pem: string

beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair
  const der = await crypto.subtle.exportKey('pkcs8', keys.privateKey) as ArrayBuffer
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`
})

type Call = { method: string; path: string; headers: Headers; body: any }
type Reply = [status: number, body: unknown]
function setup(replies: Record<string, Reply | Reply[]>, key = pem) {
  const calls: Call[] = []
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://api.github.com', '')
    const method = init.method ?? 'GET'
    calls.push({ method, path, headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body as string) : undefined })
    if (path.endsWith('/access_tokens')) return Response.json({ token: TOKEN }, { status: 201 })
    const found = replies[`${method} ${path}`]
    const reply = Array.isArray(found?.[0]) ? (found as Reply[]).shift() : found as Reply | undefined
    if (!reply) throw new Error(`no reply for ${method} ${path}`)
    return Response.json(reply[1], { status: reply[0] })
  }) as unknown as typeof fetch
  const gh = makeGitHub({ GH_APP_CLIENT_ID: 'Iv1.abc', GH_INSTALLATION_ID: '42', GH_PRIVATE_KEY: key }, () => NOW, fetchFn)
  return { gh, calls, work: () => calls.filter(c => !c.path.endsWith('/access_tokens')) }
}
const unb64url = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)))
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))

const pull = { branch: 'draft/2027-01-01', fromCommit: 'c0', fileSha: 'f0', text: 'Café — text\n', title: 'T', body: 'B' }
const ok: Record<string, Reply> = {
  [`POST ${REPO}/git/refs`]: [201, {}],
  [`PUT ${REPO}/contents/GLOSSARY.md`]: [200, {}],
  [`POST ${REPO}/pulls`]: [201, { number: 7 }],
}
const list = `GET ${REPO}/pulls?state=open&per_page=100&page=1`
const own = (ref: string, repo = 'Giftedx/rs-sdk-glossary') => ({ head: { ref, repo: { full_name: repo } } })

test('the login token is RS256, starts 60 s ago and ends within 10 minutes', async () => {
  const { gh, calls } = setup({ [list]: [200, []] })
  await gh.anyOpenDraft()
  expect(calls[0]!.path).toBe('/app/installations/42/access_tokens')
  expect(calls[0]!.body).toEqual({ repositories: ['rs-sdk-glossary'], permissions: { contents: 'write', pull_requests: 'write' } })
  const [h, p, s] = calls[0]!.headers.get('authorization')!.replace('Bearer ', '').split('.') as [string, string, string]
  expect(JSON.parse(new TextDecoder().decode(unb64url(h)))).toEqual({ alg: 'RS256', typ: 'JWT' })
  const claims = JSON.parse(new TextDecoder().decode(unb64url(p)))
  expect(claims.iss).toBe('Iv1.abc')
  expect(claims.iat).toBe(NOW / 1000 - 60)
  expect(claims.exp - NOW / 1000).toBeLessThanOrEqual(600)
  expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, unb64url(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true)
  expect(calls[1]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
  expect(calls[1]!.headers.get('user-agent')).toBe('rs-sdk-glossary')
  expect(calls[1]!.headers.get('x-github-api-version')).toBe('2022-11-28')
})
test('openPull makes a branch, writes only GLOSSARY.md, then opens the pull request', async () => {
  const { gh, work } = setup(ok)
  expect(await gh.openPull(pull)).toBe(7)
  expect(work().map(c => `${c.method} ${c.path}`)).toEqual(Object.keys(ok))
  const [ref, file, pr] = work().map(c => c.body)
  expect(ref).toEqual({ ref: 'refs/heads/draft/2027-01-01', sha: 'c0' })
  expect(file).toMatchObject({ branch: pull.branch, sha: 'f0' })
  expect(unb64(file.content)).toBe(pull.text)
  expect(pr).toEqual({ title: 'T', body: 'B', head: pull.branch, base: 'main' })
})
test('openPull starts an existing branch again from main', async () => {
  const { gh, work } = setup({
    ...ok, [`POST ${REPO}/git/refs`]: [422, { message: 'Reference already exists' }],
    [`PATCH ${REPO}/git/refs/heads/draft/2027-01-01`]: [200, {}],
  })
  expect(await gh.openPull(pull)).toBe(7)
  expect(work()[1]!.body).toEqual({ sha: 'c0', force: true })
})
test('another 422 is an error', async () => {
  const { gh } = setup({ ...ok, [`POST ${REPO}/git/refs`]: [422, { message: 'Object does not exist' }] })
  await expect(gh.openPull(pull)).rejects.toThrow('GitHub 422')
})
test('readGlossary reads the file at the commit that it returns', async () => {
  const { gh } = setup({
    [`GET ${REPO}/git/ref/heads/main`]: [200, { object: { sha: 'c9' } }],
    [`GET ${REPO}/contents/GLOSSARY.md?ref=c9`]: [200, { sha: 'f9', encoding: 'base64', content: b64('Café —').replace(/(.{4})/g, '$1\n') }],
  })
  expect(await gh.readGlossary()).toEqual({ text: 'Café —', sha: 'f9', commit: 'c9' })
})
test('a merged pull request is "merged", a closed one is "closed"', async () => {
  const path = `GET ${REPO}/pulls?state=all&head=Giftedx%3Adraft%2F2027-01-01`
  const get = (body: unknown) => setup({ [path]: [200, body] }).gh.findPull(pull.branch)
  const at = '2027-01-02T00:00:00Z'
  expect(await get([{ number: 7, state: 'closed', merged_at: at, closed_at: at }])).toEqual({ number: 7, state: 'merged', closedAt: Date.parse(at) })
  expect(await get([{ number: 7, state: 'closed', merged_at: null, closed_at: at }])).toEqual({ number: 7, state: 'closed', closedAt: Date.parse(at) })
  expect(await get([{ number: 7, state: 'open', merged_at: null, closed_at: null }])).toEqual({ number: 7, state: 'open', closedAt: null })
  expect(await get([])).toBeNull()
})
test('only a draft in this repo counts as an open draft', async () => {
  const any = (body: unknown) => setup({ [list]: [200, body] }).gh.anyOpenDraft()
  expect(await any([own('fix-typo'), own('draft/2027-01-01')])).toBe(true)
  expect(await any([own('fix-typo')])).toBe(false)
  expect(await any([own('draft/x', 'stranger/rs-sdk-glossary'), { head: { ref: 'draft/y', repo: null } }])).toBe(false)
})
test('a draft on page 2 is found', async () => {
  const { gh } = setup({ [list]: [200, Array(100).fill(own('a'))], [list.replace('&page=1', '&page=2')]: [200, [own('draft/z')]] })
  expect(await gh.anyOpenDraft()).toBe(true)
})
test('a key with \\n in one line works', async () => {
  const { gh } = setup({ [list]: [200, []] }, pem.replaceAll('\n', '\\n'))
  expect(await gh.anyOpenDraft()).toBe(false)
})
test('a PKCS#1 key gives a clear error', async () => {
  const { gh } = setup({}, '-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----')
  await expect(gh.anyOpenDraft()).rejects.toThrow('openssl pkcs8')
})
test('a GitHub error names the status and path, never the token', async () => {
  const { gh } = setup({ [list]: [403, { message: `bad ${TOKEN}` }] })
  const error = await gh.anyOpenDraft().catch((e: Error) => e.message)
  expect(error).toContain('GitHub 403')
  expect(error).toContain('/pulls')
  expect(error).not.toContain(TOKEN)
})
