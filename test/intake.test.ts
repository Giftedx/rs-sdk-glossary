import { env } from 'cloudflare:workers'
import { beforeEach, expect, test, vi } from 'vitest'
import worker from '../src/index'
import { cleanPaste } from '../src/pastes'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const paste = (id = A, body = '**Fleet**:\nAll the bots.') => `<!-- glossary-project: ${id} -->\n\n${body}`
let allowed = true
const testEnv = { ...env, PASTE_LIMIT: { limit: async () => ({ success: allowed }) } } as Env
const call = (body: string | null, method = 'POST', path = '/rs-sdk-glossary/api/paste') =>
  worker.fetch!(new Request('https://x.test' + path, { method, body }) as never, testEnv)
const rows = async () => (await env.DB.prepare('SELECT * FROM pastes ORDER BY id').all()).results

beforeEach(async () => {
  allowed = true
  await env.DB.batch(['pastes', 'daily'].map(t => env.DB.prepare(`DELETE FROM ${t}`)))
})

test('fence, chat text and CRLF are removed', () => {
  const plain = cleanPaste(paste())
  expect(plain).toEqual({ ok: true, projectId: A, body: '**Fleet**:\nAll the bots.' })
  const fenced = 'Here is your block:\r\n```markdown\r\n' + paste().replaceAll('\n', '\r\n') + '\r\n```\r\nIs it a fork?'
  expect(cleanPaste(fenced)).toEqual(plain)
})
test.each([
  ['no ID line', '**Fleet**:\nx', 'Paste the whole answer, with its ID line.'],
  ['the unfilled ID', '<!-- glossary-project: {ID} -->\n**Fleet**:\nx', 'Paste the whole answer, with its ID line.'],
  ['two different ID lines', paste(A) + '\n' + paste(B), 'Send one project at a time.'],
  ['no term', paste(A, 'hello'), 'No words found. Paste the whole answer.'],
])('%s', (_, raw, error) => expect(cleanPaste(raw)).toEqual({ ok: false, error }))

test.each([
  ['an indented block', '1. Here:\n\n   BLOCK', '   '],
  ['four backticks', 'Here:\n````markdown\nBLOCK\n````\nIs it a fork?', ''],
  ['tildes', 'Here:\n~~~\nBLOCK\n~~~\nIs it a fork?', ''],
  ['an indented fence', '1. Here:\n   ```md\nBLOCK\n   ```\n2. Is it a fork?', ''],
  ['a fence that never closes', 'Here:\n```\nBLOCK', ''],
])('%s gives the same clean text', (_, reply, indent) => {
  const raw = reply.replace('BLOCK', paste().replaceAll('\n', '\n' + indent))
  const got = cleanPaste(raw)
  expect(got).toMatchObject({ ok: true, projectId: A })
  expect(got.ok && got.body).toMatch(/\*\*Fleet\*\*:\nAll the bots\.$/)
  expect(got.ok && got.body).not.toMatch(/Is it a fork|`|~/)
})
test('a paste full of fences is read fast', () => {
  const start = performance.now()
  cleanPaste(paste() + '\n```x'.repeat(4000))
  expect(performance.now() - start).toBeLessThan(40)
})
test('a paste is saved', async () => {
  const r = await call(paste())
  expect([r.status, await r.text()]).toEqual([200, 'Saved.'])
  expect(await rows()).toMatchObject([{ project_id: A, sent_count: 0, draft_id: null }])
})
test('a second paste with the same ID replaces the first and resets sent_count', async () => {
  await call(paste())
  await env.DB.exec('UPDATE pastes SET sent_count = 3')
  await call(paste(A, '**Swarm**:\nMany.'))
  expect(await rows()).toMatchObject([{ body: '**Swarm**:\nMany.', sent_count: 0 }])
})
test('a paste already in a draft is kept, and the new one is a new row', async () => {
  await call(paste())
  await env.DB.exec('UPDATE pastes SET draft_id = 1')
  await call(paste())
  expect(await rows()).toHaveLength(2)
})
test('a paste over 20,480 bytes is refused', async () => {
  const fill = (bytes: number) => paste() + 'é'.repeat((bytes - paste().length) / 2)
  const odd = paste().length % 2
  expect((await call(fill(20_480 - odd))).status).toBe(200)
  const r = await call(fill(20_484 - odd))
  expect([r.status, await r.text()]).toEqual([413, 'Too long. The limit is 20 KB.'])
})
test('a secret is refused, not stored and not echoed', async () => {
  const r = await call(paste(A, 'PASSWORD=hunter2\n**Fleet**:\nx'))
  const text = await r.text()
  expect([r.status, text]).toEqual([400, 'Line 3 looks like a password or key. Remove it and send again.'])
  expect(await rows()).toHaveLength(0)
})
test('paste 201 of a UTC day waits for the next day', async () => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 1, 23, 59), toFake: ['Date'] })
  await env.DB.exec("INSERT INTO daily VALUES ('2027-01-01', 199)")
  expect((await call(paste())).status).toBe(200)
  const r = await call(paste(B))
  expect([r.status, await r.text()]).toEqual([429, 'Full for today. Try again tomorrow.'])
  expect(await rows()).toHaveLength(1)
  vi.setSystemTime(Date.UTC(2027, 0, 2, 0, 1))
  expect((await call(paste(B))).status).toBe(200)
  vi.useRealTimers()
})
test('a visitor who sends too fast must wait', async () => {
  allowed = false
  const r = await call(paste())
  expect([r.status, await r.text()]).toEqual([429, 'Too fast. Wait a minute.'])
})
test('other methods and paths', async () => {
  expect((await call(null, 'GET')).status).toBe(405)
  expect((await call(null, 'GET', '/rs-sdk-glossary/api/nope')).status).toBe(404)
})
