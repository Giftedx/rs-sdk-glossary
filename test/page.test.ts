import { env } from 'cloudflare:workers'
import { afterEach, expect, test, vi } from 'vitest'
import headers from '../public/_headers?raw'
import html from '../public/index.html?raw'
import prompt1 from '../public/prompt-1.txt?raw'
import prompt3 from '../public/prompt-3.txt?raw'
import worker from '../src/index'
import { fx } from './fixtures/glossary'

afterEach(() => vi.unstubAllGlobals())
const count = () => worker.fetch!(new Request('https://x.test/api/count') as never, env)

test('prompt 1 has one {ID}', () => expect(prompt1.split('{ID}')).toHaveLength(2))
test('prompt 3 points at the shared glossary', () =>
  expect(prompt3).toContain('https://raw.githubusercontent.com/Giftedx/rs-sdk-glossary/main/GLOSSARY.md'))
test('count comes from the glossary', async () => {
  vi.stubGlobal('fetch', async () => new Response(fx))
  expect(await (await count()).json()).toEqual({ count: 5 })
})
test('GitHub down gives 503, not a wrong number', async () => {
  vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }))
  expect((await count()).status).toBe(503)
  vi.stubGlobal('fetch', async () => { throw new Error('offline') })
  expect((await count()).status).toBe(503)
})
test('the page says what it is', () => {
  expect(html).toContain('Community made')
  expect(html).not.toMatch(/official/i)
  expect(html).not.toMatch(/<script>|<style>| style=| on\w+=/)
})
test('the CSP allows only this site', () => expect(headers).toContain("default-src 'none'; script-src 'self'; style-src 'self'"))
