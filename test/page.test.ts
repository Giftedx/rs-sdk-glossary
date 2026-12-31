import { env } from 'cloudflare:workers'
import { afterEach, expect, test, vi } from 'vitest'
import headers from '../public/_headers?raw'
import html from '../public/rs-sdk-glossary/index.html?raw'
import css from '../public/rs-sdk-glossary/style.css?raw'
import script from '../public/rs-sdk-glossary/app.js?raw'
import words from '../public/rs-sdk-glossary/words/index.html?raw'
import wordsScript from '../public/rs-sdk-glossary/words/words.js?raw'
import prompt1 from '../public/rs-sdk-glossary/prompt-1.txt?raw'
import prompt3 from '../public/rs-sdk-glossary/prompt-3.txt?raw'
import worker from '../src/index'
import { fx } from './fixtures/glossary'

afterEach(() => vi.unstubAllGlobals())
const count = () => worker.fetch!(new Request('https://x.test/rs-sdk-glossary/api/count') as never, env)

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
test('the word list comes from the glossary', async () => {
  vi.stubGlobal('fetch', async () => new Response(fx))
  const r = await worker.fetch!(new Request('https://x.test/rs-sdk-glossary/api/words') as never, env)
  expect(await r.json()).toMatchObject([{ title: 'Items' }, {}, {}, {}])
})
test('nobody has to leave the site to read the words', () => {
  for (const page of [html, words]) expect(page).not.toMatch(/github/i)
  expect(html).toContain('href="words/"')
})
test('a shared link explains itself', () => {
  for (const page of [html, words])
    for (const name of ['og:title', 'og:description', 'og:site_name', 'og:image:alt', 'twitter:card']) expect(page).toMatch(new RegExp(`"${name}" content="[^"]+"`))
  expect(html).toContain('"og:image" content="https://ha.ggis.xyz/rs-sdk-glossary/preview.png"')
})
test('the page says what it is', () => {
  expect(html).toContain('Community made')
  expect(html).not.toMatch(/official/i)
  expect(html).not.toMatch(/<script>|<style>| style=| on\w+=/)
})
test('every path in the page is relative, so the site works in a folder', () => {
  for (const text of [html, script, css, words, wordsScript]) expect(text).not.toMatch(/(?:href="|src="|url\(|fetch\(['"`])\//)
})
test('an address outside the folder is not the API', async () => {
  expect((await worker.fetch!(new Request('https://x.test/api/count') as never, env)).status).toBe(404)
})
test('the CSP allows only this site', () => expect(headers).toContain("default-src 'none'; script-src 'self'; style-src 'self'"))
